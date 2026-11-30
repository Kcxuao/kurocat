use windows_sys::Win32::Security::Credentials::*;

pub(crate) fn read(target: &str) -> Option<String> {
    let target: Vec<u16> = target.encode_utf16().chain(Some(0)).collect();
    let mut ptr: *mut CREDENTIALW = std::ptr::null_mut();
    unsafe {
        if CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut ptr) == 0 {
            return None;
        }
        let entry = &*ptr;
        let secret = if entry.CredentialBlobSize == 0 {
            None
        } else {
            String::from_utf8(
                std::slice::from_raw_parts(entry.CredentialBlob, entry.CredentialBlobSize as usize)
                    .to_vec(),
            )
            .ok()
        };
        CredFree(ptr.cast());
        secret
    }
}

pub(crate) fn write(target: &str, secret: &str) -> Result<(), String> {
    if secret.len() > 2000 || secret.contains('\0') {
        return Err("密码过长或包含无效字符。".into());
    }
    let mut wide: Vec<u16> = target.encode_utf16().chain(Some(0)).collect();
    let ok = unsafe {
        if secret.is_empty() {
            if read(target).is_none() {
                return Ok(());
            }
            CredDeleteW(wide.as_ptr(), CRED_TYPE_GENERIC, 0)
        } else {
            let mut entry: CREDENTIALW = std::mem::zeroed();
            entry.Type = CRED_TYPE_GENERIC;
            entry.TargetName = wide.as_mut_ptr();
            entry.CredentialBlob = secret.as_ptr() as *mut u8;
            entry.CredentialBlobSize = secret.len() as u32;
            entry.Persist = CRED_PERSIST_LOCAL_MACHINE;
            CredWriteW(&entry, 0)
        }
    };
    if ok == 0 {
        Err("Windows 凭据管理器无法保存密码。".into())
    } else {
        Ok(())
    }
}
