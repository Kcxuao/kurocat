use serde::{Deserialize, Serialize};
use std::{
    collections::HashMap,
    fs,
    hash::{DefaultHasher, Hash, Hasher},
    io::{self, BufRead, BufReader, Read, Seek, SeekFrom},
    path::{Path, PathBuf},
    sync::{
        atomic::{AtomicBool, Ordering},
        Mutex, OnceLock,
    },
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Emitter, Manager, WebviewWindow};

const NOTICE_MS: u64 = 4500;
const TURN_TIMEOUT_MS: u64 = 8 * 3600 * 1000;
const RETAIN_MS: u64 = 24 * 3600 * 1000;

#[derive(Clone, Copy, Debug, PartialEq, Eq, Deserialize, Serialize)]
#[serde(rename_all = "snake_case")]
enum Kind {
    Idle,
    Working,
    Approval,
    Done,
    Interrupted,
    Ended,
}

#[derive(Deserialize)]
struct Hook {
    hook_event_name: String,
    session_id: String,
    turn_id: Option<String>,
    tool_name: Option<String>,
}

#[derive(Deserialize, Serialize)]
struct Event {
    session: String,
    turn: String,
    kind: Kind,
    at: u64,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    tool: Option<String>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
#[serde(rename_all = "snake_case")]
enum Phase {
    Disabled,
    Waiting,
    Idle,
    Working,
    Approval,
    Done,
    Interrupted,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
struct Notice {
    session: String,
    kind: Kind,
    at: u64,
}

#[derive(Clone, Debug, PartialEq, Eq, Serialize)]
struct View {
    phase: Phase,
    active: usize,
    pending: usize,
    unread: usize,
    notices: Vec<Notice>,
    quiet: bool,
}

pub(crate) struct State {
    enabled: AtomicBool,
    working: AtomicBool,
    attention: AtomicBool,
    handoff_requested: AtomicBool,
}

impl Default for State {
    fn default() -> Self {
        Self {
            enabled: AtomicBool::new(enabled_path().is_file()),
            working: AtomicBool::new(false),
            attention: AtomicBool::new(false),
            handoff_requested: AtomicBool::new(false),
        }
    }
}

fn app_dir() -> PathBuf {
    crate::config::app_data_dir()
}
fn events_dir() -> PathBuf {
    app_dir().join("codex-work-events")
}
fn enabled_path() -> PathBuf {
    app_dir().join("codex-work-enabled")
}

fn read_path() -> PathBuf {
    app_dir().join("codex-handoff-read")
}

fn now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_millis() as u64
}

fn event_from_hook(hook: Hook, at: u64) -> Option<Event> {
    let kind = match hook.hook_event_name.as_str() {
        "SessionStart" => Kind::Idle,
        "UserPromptSubmit" | "PostToolUse" | "PreModelRequest" => Kind::Working,
        "PermissionRequest" => Kind::Approval,
        "Stop" => Kind::Done,
        "Interrupt" => Kind::Interrupted,
        "SessionEnd" => Kind::Ended,
        _ => return None,
    };
    let turn = match kind {
        Kind::Idle | Kind::Ended => String::new(),
        _ => hook.turn_id?,
    };
    if hook.session_id.is_empty() || (turn.is_empty() && !matches!(kind, Kind::Idle | Kind::Ended))
    {
        return None;
    }
    Some(Event {
        session: hook.session_id,
        turn,
        kind,
        at,
        tool: hook.tool_name,
    })
}

fn accept_hook(hook: Hook) -> Option<()> {
    let resume = matches!(
        hook.hook_event_name.as_str(),
        "PostToolUse" | "PreModelRequest"
    );
    let mut event = event_from_hook(hook, now())?;
    let mut key = DefaultHasher::new();
    (&event.session, &event.turn, event.kind == Kind::Ended).hash(&mut key);
    let dir = events_dir();
    let target = dir.join(format!("{:016x}.json", key.finish()));
    if resume {
        let previous: Event = serde_json::from_slice(&fs::read(&target).ok()?).ok()?;
        if previous.kind != Kind::Approval
            || event
                .tool
                .as_ref()
                .zip(previous.tool.as_ref())
                .is_some_and(|(completed, pending)| completed != pending)
        {
            return None;
        }
    }
    if event.kind != Kind::Approval {
        event.tool = None;
    }
    let temp = target.with_extension(format!("{}.tmp", std::process::id()));
    let body = serde_json::to_vec(&event).ok()?;
    let result = fs::create_dir_all(dir)
        .and_then(|()| fs::write(&temp, body))
        .and_then(|()| fs::rename(&temp, target));
    if result.is_err() {
        let _ = fs::remove_file(temp);
    }
    result.ok()
}

// Invoked by Codex as a short-lived subprocess. Only lifecycle data goes on disk.
pub fn codex_hook() {
    let mut bytes = Vec::new();
    if io::stdin()
        .take(32 * 1024 * 1024)
        .read_to_end(&mut bytes)
        .is_ok()
        && enabled_path().is_file()
    {
        if let Ok(hook) = serde_json::from_slice(&bytes) {
            accept_hook(hook);
        }
    }
    println!("{{}}");
}

fn summarize(enabled: bool, events: &[Event], at: u64) -> View {
    handoff_view(enabled, events, at, 0, false)
}

fn handoff_view(enabled: bool, events: &[Event], at: u64, read_at: u64, quiet: bool) -> View {
    let mut view = View {
        phase: Phase::Disabled,
        active: 0,
        pending: 0,
        unread: 0,
        notices: vec![],
        quiet,
    };
    if !enabled {
        return view;
    }
    let mut latest = HashMap::<&str, &Event>::new();
    for event in events.iter().filter(|event| event.kind != Kind::Idle) {
        let entry = latest.entry(&event.session).or_insert(event);
        if event.at >= entry.at {
            *entry = event;
        }
    }
    for event in latest
        .values()
        .filter(|event| at.saturating_sub(event.at) < TURN_TIMEOUT_MS)
    {
        match event.kind {
            Kind::Approval => {
                view.pending += 1;
                view.notices.push(Notice {
                    session: event.session.clone(),
                    kind: event.kind,
                    at: event.at,
                });
            }
            Kind::Working => {
                view.active += 1;
                view.notices.push(Notice {
                    session: event.session.clone(),
                    kind: event.kind,
                    at: event.at,
                });
            }
            _ => {}
        }
    }
    for event in events
        .iter()
        .filter(|event| event.kind == Kind::Done && event.at > read_at)
    {
        view.unread += 1;
        view.notices.push(Notice {
            session: event.session.clone(),
            kind: event.kind,
            at: event.at,
        });
    }
    view.notices.sort_by_key(|notice| {
        let rank = match notice.kind {
            Kind::Approval => 0,
            Kind::Done => 1,
            _ => 2,
        };
        (rank, std::cmp::Reverse(notice.at))
    });
    view.phase = if view.pending > 0 {
        Phase::Approval
    } else if view.active > 0 {
        Phase::Working
    } else {
        match events.iter().max_by_key(|event| event.at) {
            None => Phase::Waiting,
            Some(event) if at.saturating_sub(event.at) < NOTICE_MS => match event.kind {
                Kind::Done if event.at > read_at => Phase::Done,
                Kind::Interrupted => Phase::Interrupted,
                _ => Phase::Idle,
            },
            Some(_) => Phase::Idle,
        }
    };
    view
}

fn read_state(enabled: bool, quiet: bool) -> View {
    if !enabled {
        return summarize(false, &[], now());
    }
    let at = now();
    let enabled_since = fs::read_to_string(enabled_path())
        .ok()
        .and_then(|value| value.parse::<u64>().ok())
        .unwrap_or(0);
    let mut events = fs::read_dir(events_dir())
        .into_iter()
        .flatten()
        .filter_map(Result::ok)
        .filter_map(|entry| {
            let file = entry.path();
            if file.extension().and_then(|ext| ext.to_str()) != Some("json")
                || entry.metadata().ok()?.len() > 4096
            {
                return None;
            }
            let event: Event = serde_json::from_slice(&fs::read(&file).ok()?).ok()?;
            if at.saturating_sub(event.at) >= RETAIN_MS {
                let _ = fs::remove_file(file);
                return None;
            }
            (event.at >= enabled_since).then_some(event)
        })
        .collect::<Vec<_>>();
    reconcile(&mut events, at);
    let read_at = fs::read_to_string(read_path())
        .ok()
        .and_then(|value| value.parse().ok())
        .unwrap_or(0);
    handoff_view(true, &events, at, read_at, quiet)
}

#[derive(Default)]
struct Transcript {
    offsets: HashMap<PathBuf, u64>,
    searched: Option<Instant>,
    finished: HashMap<String, (Kind, Option<u64>)>,
}

fn matches_transcript(name: &str, session: &str) -> bool {
    name.starts_with("rollout-")
        && (name.ends_with(session) || name.contains(&format!("-{session}_")))
}

fn find_transcripts(dir: &Path, session: &str, depth: u8, offsets: &mut HashMap<PathBuf, u64>) {
    for entry in fs::read_dir(dir).into_iter().flatten().flatten() {
        let Ok(kind) = entry.file_type() else {
            continue;
        };
        let path = entry.path();
        if kind.is_dir() && depth != 0 {
            find_transcripts(&path, session, depth - 1, offsets);
        } else if kind.is_file()
            && path
                .file_stem()
                .and_then(|s| s.to_str())
                .is_some_and(|name| matches_transcript(name, session))
            && path.extension().and_then(|s| s.to_str()) == Some("jsonl")
        {
            offsets.entry(path).or_default();
        }
    }
}

fn finished_event(line: &[u8]) -> Option<(String, Kind, Option<u64>)> {
    #[derive(Deserialize)]
    struct Record {
        #[serde(rename = "type")]
        category: String,
        payload: Payload,
    }
    #[derive(Deserialize)]
    struct Payload {
        #[serde(rename = "type")]
        kind: String,
        turn_id: String,
        completed_at: Option<u64>,
    }

    let record: Record = serde_json::from_slice(line).ok()?;
    if record.category != "event_msg" {
        return None;
    }
    let phase = match record.payload.kind.as_str() {
        "task_complete" => Kind::Done,
        "turn_aborted" => Kind::Interrupted,
        _ => return None,
    };
    Some((
        record.payload.turn_id,
        phase,
        record
            .payload
            .completed_at
            .map(|secs| secs.saturating_mul(1000)),
    ))
}

impl Transcript {
    fn refresh(&mut self, root: &Path, session: &str) {
        if self
            .searched
            .is_none_or(|time| time.elapsed() > Duration::from_secs(5))
        {
            self.searched = Some(Instant::now());
            find_transcripts(root, session, 3, &mut self.offsets);
        }
        for (path, offset) in &mut self.offsets {
            let Ok(mut file) = fs::File::open(path) else {
                continue;
            };
            let Ok(info) = file.metadata() else {
                continue;
            };
            if info.len() < *offset {
                *offset = 0;
            }
            if info.len() == *offset || file.seek(SeekFrom::Start(*offset)).is_err() {
                continue;
            }
            let mut reader = BufReader::new(file);
            let mut line = Vec::new();
            while let Ok(count) = reader.read_until(b'\n', &mut line) {
                if count == 0 || !line.ends_with(b"\n") {
                    break;
                }
                *offset += count as u64;
                if let Some((turn, kind, ended)) = finished_event(&line) {
                    self.finished.insert(turn, (kind, ended));
                }
                line.clear();
            }
        }
    }
}

fn reconcile(events: &mut [Event], at: u64) {
    static TRANSCRIPTS: OnceLock<Mutex<HashMap<String, Transcript>>> = OnceLock::new();
    let Some(home) = std::env::var_os("CODEX_HOME")
        .map(PathBuf::from)
        .or_else(|| {
            std::env::var_os("USERPROFILE").map(|profile| PathBuf::from(profile).join(".codex"))
        })
    else {
        return;
    };
    let root = home.join("sessions");
    let mut transcripts = TRANSCRIPTS.get_or_init(Default::default).lock().unwrap();
    for event in events.iter_mut().filter(|event| {
        matches!(event.kind, Kind::Working | Kind::Approval)
            && at.saturating_sub(event.at) < TURN_TIMEOUT_MS
    }) {
        if event.session.len() != 36
            || !event
                .session
                .bytes()
                .all(|c| c.is_ascii_hexdigit() || c == b'-')
        {
            continue;
        }
        let transcript = transcripts.entry(event.session.clone()).or_default();
        transcript.refresh(&root, &event.session);
        if let Some(&(kind, ended)) = transcript.finished.get(&event.turn) {
            event.kind = kind;
            event.at = ended.unwrap_or(event.at).max(event.at);
        }
    }
}

fn supported(window: &WebviewWindow, edit: bool) -> Result<(), String> {
    if !crate::win_needs_win7_ulw()
        && (window.label() == "menu" || (!edit && window.label() == "main"))
    {
        Ok(())
    } else {
        Err("此窗口无法操作工作模式。".into())
    }
}

#[tauri::command]
pub(crate) fn get_work_mode(
    window: WebviewWindow,
    app: AppHandle,
) -> Result<serde_json::Value, String> {
    supported(&window, false)?;
    let state = app.state::<State>();
    let view = read_state(
        state.enabled.load(Ordering::Acquire),
        crate::mood::quiet(&app),
    );
    let config = if window.label() == "menu" {
        let executable = std::env::current_exe().map_err(|e| e.to_string())?;
        let path = executable.to_string_lossy().replace('\'', "''");
        let command = format!("powershell.exe -NoProfile -NonInteractive -Command \"[Console]::In.ReadToEnd() | & '{path}' --codex-hook\"");
        let hooks = [
            "SessionStart",
            "UserPromptSubmit",
            "PermissionRequest",
            "PostToolUse",
            "PreModelRequest",
            "Stop",
            "Interrupt",
            "SessionEnd",
        ]
        .into_iter()
        .map(|name| {
            (
                name.to_owned(),
                serde_json::json!([{"hooks":[{"type":"command","command":command,"timeout":3}]}]),
            )
        })
        .collect::<serde_json::Map<_, _>>();
        Some(
            serde_json::to_string_pretty(&serde_json::json!({"hooks":hooks}))
                .map_err(|e| e.to_string())?,
        )
    } else {
        None
    };
    let open_handoff =
        window.label() == "menu" && state.handoff_requested.swap(false, Ordering::AcqRel);
    Ok(serde_json::json!({"status":view,"hooks":config,"openHandoff":open_handoff}))
}

#[tauri::command]
pub(crate) fn set_work_mode(
    window: WebviewWindow,
    app: AppHandle,
    enabled: bool,
) -> Result<(), String> {
    supported(&window, true)?;
    if enabled {
        fs::create_dir_all(app_dir())
            .and_then(|()| fs::write(enabled_path(), now().to_string()))
            .map_err(|e| e.to_string())?;
    } else if let Err(error) = fs::remove_file(enabled_path()) {
        if error.kind() != io::ErrorKind::NotFound {
            return Err(error.to_string());
        }
    }
    let state = app.state::<State>();
    state.enabled.store(enabled, Ordering::Release);
    if !enabled {
        state.working.store(false, Ordering::Release);
        state.attention.store(false, Ordering::Release);
    }
    Ok(())
}

pub(crate) fn is_working(app: &AppHandle) -> bool {
    app.try_state::<State>()
        .is_some_and(|state| state.working.load(Ordering::Acquire))
}

pub(crate) fn has_attention(app: &AppHandle) -> bool {
    app.try_state::<State>()
        .is_some_and(|state| state.attention.load(Ordering::Acquire))
}

#[tauri::command]
pub(crate) async fn open_codex_handoff(
    window: WebviewWindow,
    app: AppHandle,
) -> Result<(), String> {
    supported(&window, false)?;
    let state = app.state::<State>();
    state.handoff_requested.store(true, Ordering::Release);
    if let Err(err) = crate::open_context_menu(app.clone()).await {
        state.handoff_requested.store(false, Ordering::Release);
        return Err(err);
    }
    app.emit_to("menu", "kuro-open-codex-handoff", ())
        .map_err(|err| err.to_string())
}

#[tauri::command]
pub(crate) fn clear_codex_handoff(window: WebviewWindow, app: AppHandle) -> Result<(), String> {
    supported(&window, true)?;
    let state = app.state::<State>();
    let view = read_state(state.enabled.load(Ordering::Acquire), false);
    if let Some(latest) = view
        .notices
        .iter()
        .filter(|notice| notice.kind == Kind::Done)
        .map(|notice| notice.at)
        .max()
    {
        fs::create_dir_all(app_dir())
            .and_then(|()| fs::write(read_path(), latest.to_string()))
            .map_err(|err| err.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub(crate) fn open_codex_desktop(window: WebviewWindow) -> Result<(), String> {
    use std::os::windows::process::CommandExt;
    supported(&window, true)?;
    std::process::Command::new("explorer.exe")
        .arg(r"shell:AppsFolder\OpenAI.Codex_2p2nqsd0c76g0!App")
        .creation_flags(0x08000000)
        .spawn()
        .map(|_| ())
        .map_err(|err| format!("无法打开 Codex：{err}"))
}

pub(crate) fn start(app: AppHandle) {
    if crate::win_needs_win7_ulw() {
        return;
    }
    std::thread::spawn(move || {
        let state = app.state::<State>();
        let mut last = None;
        loop {
            let view = read_state(
                state.enabled.load(Ordering::Acquire),
                crate::mood::quiet(&app),
            );
            state
                .working
                .store(view.active > 0 || view.pending > 0, Ordering::Release);
            state
                .attention
                .store(view.pending > 0 || view.unread > 0, Ordering::Release);
            if last.as_ref() != Some(&view) {
                let _ = app.emit_to("main", "kuro-codex-work", &view);
                let _ = app.emit_to("menu", "kuro-codex-work", &view);
                last = Some(view);
            }
            std::thread::sleep(Duration::from_millis(400));
        }
    });
}

#[cfg(test)]
mod tests {
    use super::*;
    fn event(session: &str, kind: Kind, at: u64) -> Event {
        Event {
            session: session.into(),
            turn: "t".into(),
            kind,
            at,
            tool: None,
        }
    }
    #[test]
    fn pending_takes_priority_and_newer_events_clear_it() {
        let events = [
            event("a", Kind::Approval, 200),
            event("b", Kind::Working, 150),
            event("c", Kind::Done, 160),
        ];
        let waiting = handoff_view(true, &events, 220, 0, true);
        assert_eq!(
            (
                waiting.phase,
                waiting.pending,
                waiting.active,
                waiting.unread
            ),
            (Phase::Approval, 1, 1, 1)
        );
        assert_eq!(waiting.notices[0].kind, Kind::Approval);
        let mut events = Vec::from(events);
        events.push(event("a", Kind::Working, 240));
        let resumed = handoff_view(true, &events, 250, 160, false);
        assert_eq!(
            (
                resumed.phase,
                resumed.pending,
                resumed.active,
                resumed.unread
            ),
            (Phase::Working, 0, 2, 0)
        );
        events.push(event("b", Kind::Approval, 260));
        events.push(event("b", Kind::Interrupted, 280));
        assert_eq!(handoff_view(true, &events, 300, 0, false).pending, 0);
    }

    #[test]
    fn active_turn_wins_until_all_sessions_finish() {
        let events = [event("a", Kind::Working, 100), event("b", Kind::Done, 200)];
        assert_eq!(summarize(true, &events, 220).phase, Phase::Working);
        let events = [
            event("a", Kind::Interrupted, 300),
            event("b", Kind::Done, 200),
        ];
        assert_eq!(summarize(true, &events, 310).phase, Phase::Interrupted);
        assert_eq!(summarize(true, &events, 5000).phase, Phase::Idle);
    }
    #[test]
    fn finds_resumed_transcripts_alongside_base_transcript() {
        let session = "01a216c5-b0d7-7903-8b40-945a1eda5b1d";
        assert!(matches_transcript(
            &format!("rollout-2026-11-26T16-07-05-{session}"),
            session
        ));
        assert!(matches_transcript(
            &format!("rollout-2026-11-26T16-07-05-{session}_01a216e4-d50c-7180-9a9b-7fd873908240"),
            session
        ));
        assert!(!matches_transcript(
            &format!("rollout-2026-11-26T16-07-05-other-{session}x"),
            session
        ));
    }

    #[test]
    fn desktop_transcript_finishes_missing_hooks() {
        let parsed = finished_event(br#"{"type":"event_msg","payload":{"type":"task_complete","turn_id":"turn-a","completed_at":1795699121,"last_agent_message":"ignored"}}"#);
        assert_eq!(
            parsed,
            Some(("turn-a".into(), Kind::Done, Some(1795699121000)))
        );
        let records = [event("a", Kind::Working, 100), event("a", Kind::Done, 200)];
        assert_eq!(summarize(true, &records, 220).phase, Phase::Done);
    }

    #[test]
    fn ended_session_and_disabled_mode_clear_work() {
        let events = [event("a", Kind::Working, 100), event("a", Kind::Ended, 200)];
        assert_eq!(summarize(true, &events, 220).phase, Phase::Idle);
        assert_eq!(summarize(false, &events, 220).phase, Phase::Disabled);
    }
}
