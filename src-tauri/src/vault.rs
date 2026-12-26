//! 访问令牌只交给当前操作系统的凭据库。
#[cfg(any(windows, target_os = "macos"))]
const SERVICE: &str = "io.github.kirigiri-laina.bangumi-timetable";
const ERROR: &str = "Credential storage is unavailable";

#[cfg(windows)]
mod native {
    use super::*;
    use windows_sys::Win32::{
        Foundation::{GetLastError, ERROR_NOT_FOUND},
        Security::Credentials::*,
    };

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(Some(0)).collect()
    }
    fn key(id: &str) -> Vec<u16> {
        wide(&format!("{SERVICE}/Bangumi/{id}"))
    }

    pub fn read(id: &str) -> Result<Option<String>, String> {
        let target = key(id);
        let mut raw = std::ptr::null_mut();
        // CredRead 分配的内存由 CredFree 释放。复制返回值后不再引用该内存。
        unsafe {
            if CredReadW(target.as_ptr(), CRED_TYPE_GENERIC, 0, &mut raw) == 0 {
                return if GetLastError() == ERROR_NOT_FOUND {
                    Ok(None)
                } else {
                    Err(ERROR.into())
                };
            }
            let c = &*raw;
            let result = if c.CredentialBlobSize == 0 || c.CredentialBlob.is_null() {
                Err(ERROR.into())
            } else {
                let bytes =
                    std::slice::from_raw_parts(c.CredentialBlob, c.CredentialBlobSize as usize);
                String::from_utf8(bytes.to_vec())
                    .map(Some)
                    .map_err(|_| ERROR.to_owned())
            };
            CredFree(raw.cast());
            result
        }
    }
    pub fn write(id: &str, token: &str) -> Result<(), String> {
        let mut target = key(id);
        let mut user = wide(id);
        let cred = CREDENTIALW {
            Type: CRED_TYPE_GENERIC,
            TargetName: target.as_mut_ptr(),
            UserName: user.as_mut_ptr(),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            CredentialBlobSize: token.len() as u32,
            CredentialBlob: token.as_ptr().cast_mut(),
            ..Default::default()
        };
        // 所有缓冲区均在调用完成后释放。
        if unsafe { CredWriteW(&cred, 0) } == 0 {
            return Err(ERROR.into());
        }
        Ok(())
    }
    pub fn remove(id: &str) -> Result<(), String> {
        let target = key(id);
        unsafe {
            if CredDeleteW(target.as_ptr(), CRED_TYPE_GENERIC, 0) == 0
                && GetLastError() != ERROR_NOT_FOUND
            {
                return Err(ERROR.into());
            }
        }
        Ok(())
    }
}

#[cfg(target_os = "macos")]
mod native {
    use super::*;
    use security_framework::passwords::{
        delete_generic_password, get_generic_password, set_generic_password,
    };
    const NOT_FOUND: i32 = -25300;

    pub fn read(id: &str) -> Result<Option<String>, String> {
        match get_generic_password(SERVICE, id) {
            Ok(bytes) => String::from_utf8(bytes).map(Some).map_err(|_| ERROR.into()),
            Err(e) if e.code() == NOT_FOUND => Ok(None),
            Err(_) => Err(ERROR.into()),
        }
    }
    pub fn write(id: &str, token: &str) -> Result<(), String> {
        set_generic_password(SERVICE, id, token.as_bytes()).map_err(|_| ERROR.into())
    }
    pub fn remove(id: &str) -> Result<(), String> {
        match delete_generic_password(SERVICE, id) {
            Ok(()) => Ok(()),
            Err(e) if e.code() == NOT_FOUND => Ok(()),
            Err(_) => Err(ERROR.into()),
        }
    }
}

#[cfg(not(any(windows, target_os = "macos", target_os = "android")))]
mod native {
    use super::*;
    pub fn read(_: &str) -> Result<Option<String>, String> {
        Ok(None)
    }
    pub fn write(_: &str, _: &str) -> Result<(), String> {
        Err(ERROR.into())
    }
    pub fn remove(_: &str) -> Result<(), String> {
        Ok(())
    }
}

#[cfg(not(target_os = "android"))]
pub struct Vault;

#[cfg(not(target_os = "android"))]
impl Vault {
    pub fn read(&self, id: &str) -> Result<Option<String>, String> {
        native::read(id)
    }
    pub fn write(&self, id: &str, token: &str) -> Result<(), String> {
        native::write(id, token)
    }
    pub fn remove(&self, id: &str) -> Result<(), String> {
        native::remove(id)
    }
}

#[cfg(target_os = "android")]
pub struct Vault(pub tauri::plugin::PluginHandle<tauri::Wry>);

#[cfg(target_os = "android")]
impl Vault {
    pub fn read(&self, id: &str) -> Result<Option<String>, String> {
        self.0
            .run_mobile_plugin("readCredential", serde_json::json!({ "id": id }))
            .map_err(|_| ERROR.into())
    }
    pub fn write(&self, id: &str, token: &str) -> Result<(), String> {
        self.0
            .run_mobile_plugin(
                "writeCredential",
                serde_json::json!({ "id": id, "token": token }),
            )
            .map_err(|_| ERROR.into())
    }
    pub fn remove(&self, id: &str) -> Result<(), String> {
        self.0
            .run_mobile_plugin("removeCredential", serde_json::json!({ "id": id }))
            .map_err(|_| ERROR.into())
    }
}

#[cfg(all(test, windows))]
mod tests {
    use super::native::{read, remove, write};
    #[test]
    #[ignore = "requires an interactive Windows user profile"]
    fn credential_roundtrip() {
        // 测试键含非数字前缀，与真实账户的数字 ID 隔离。
        let id = format!(
            "test-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        );
        let sample = "test-only-not-a-real-credential";
        write(&id, sample).unwrap();
        let saved = read(&id);
        remove(&id).unwrap();
        assert!(saved.unwrap().as_deref() == Some(sample));
        assert!(read(&id).unwrap().is_none());
        remove(&id).unwrap();
    }
}
