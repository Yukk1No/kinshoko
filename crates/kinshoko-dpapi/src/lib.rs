//! Windows DPAPI（`CryptProtectData`）当前用户范围的安全封装。
//!
//! 不传 `CRYPTPROTECT_LOCAL_MACHINE`：密文只能由加密时的 Windows 用户解密。禁止 UI，
//! 后台读写不会弹出系统提示。接口只看到字节；调用方决定编码与存放位置。

#[cfg(windows)]
#[allow(unsafe_code)]
mod imp {
    use std::io;

    use windows::Win32::Foundation::{HLOCAL, LocalFree};
    use windows::Win32::Security::Cryptography::{
        CRYPT_INTEGER_BLOB, CRYPTPROTECT_UI_FORBIDDEN, CryptProtectData, CryptUnprotectData,
    };
    use windows::core::PCWSTR;
    use windows_registry::LOCAL_MACHINE;

    struct OutputBlob(CRYPT_INTEGER_BLOB);

    impl OutputBlob {
        fn new() -> OutputBlob {
            OutputBlob(CRYPT_INTEGER_BLOB::default())
        }

        fn bytes(&self) -> io::Result<&[u8]> {
            if self.0.pbData.is_null() || self.0.cbData == 0 {
                return Err(io::Error::other("DPAPI returned an empty blob"));
            }
            // SAFETY：CryptProtectData/CryptUnprotectData 成功时保证 pbData 指向 cbData
            // 字节的本地分配；OutputBlob 拥有这块内存，切片不超过它的生命周期。
            Ok(unsafe { std::slice::from_raw_parts(self.0.pbData, self.0.cbData as usize) })
        }
    }

    impl Drop for OutputBlob {
        fn drop(&mut self) {
            if !self.0.pbData.is_null() {
                // SAFETY：pbData 只由 DPAPI 输出写入，按 DPAPI 约定用 LocalFree 释放一次。
                let _ = unsafe { LocalFree(Some(HLOCAL(self.0.pbData.cast()))) };
            }
        }
    }

    fn input(data: &[u8]) -> io::Result<CRYPT_INTEGER_BLOB> {
        Ok(CRYPT_INTEGER_BLOB {
            cbData: data.len().try_into().map_err(io::Error::other)?,
            pbData: data.as_ptr().cast_mut(),
        })
    }

    /// DPAPI 的用户密钥在域漫游配置下可能跟到另一台电脑；MachineGuid 只做额外熵，
    /// 让复制出去的密文仍解不开。它不是主密钥，真正的机密性仍由当前用户的 DPAPI 密钥提供。
    fn entropy() -> io::Result<Vec<u8>> {
        let key = LOCAL_MACHINE
            .open(r"SOFTWARE\Microsoft\Cryptography")
            .map_err(io::Error::other)?;
        let machine = key.get_string("MachineGuid").map_err(io::Error::other)?;
        Ok(format!("kinshoko-dpapi:{machine}").into_bytes())
    }

    pub fn protect(data: &[u8]) -> io::Result<Vec<u8>> {
        let data = input(data)?;
        let entropy = entropy()?;
        let entropy_blob = input(&entropy)?;
        let mut output = OutputBlob::new();
        // SAFETY：data 与 entropy_blob 在本调用期间活着；output 接收 DPAPI 新分配的内存并随后复制出来。
        // 不带 CRYPTPROTECT_LOCAL_MACHINE，因此是当前用户范围。
        unsafe {
            CryptProtectData(
                &data,
                PCWSTR::null(),
                Some(&entropy_blob),
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output.0,
            )
        }
        .map_err(io::Error::other)?;
        Ok(output.bytes()?.to_vec())
    }

    pub fn unprotect(data: &[u8]) -> io::Result<Vec<u8>> {
        let data = input(data)?;
        let entropy = entropy()?;
        let entropy_blob = input(&entropy)?;
        let mut output = OutputBlob::new();
        // SAFETY：同 protect；output 是 DPAPI 新分配的内存，由 OutputBlob 释放。
        unsafe {
            CryptUnprotectData(
                &data,
                None,
                Some(&entropy_blob),
                None,
                None,
                CRYPTPROTECT_UI_FORBIDDEN,
                &mut output.0,
            )
        }
        .map_err(io::Error::other)?;
        Ok(output.bytes()?.to_vec())
    }

    #[cfg(test)]
    mod tests {
        #[test]
        fn protected_bytes_round_trip_and_do_not_show_the_secret() {
            let protected = super::protect(b"refresh-token").unwrap();
            assert_ne!(protected, b"refresh-token");
            assert!(
                !protected
                    .windows(b"refresh-token".len())
                    .any(|w| w == b"refresh-token")
            );
            assert_eq!(super::unprotect(&protected).unwrap(), b"refresh-token");
            assert!(super::unprotect(b"not a dpapi blob").is_err());
        }
    }
}

#[cfg(not(windows))]
mod imp {
    use std::io;

    pub fn protect(_: &[u8]) -> io::Result<Vec<u8>> {
        Err(io::Error::new(
            io::ErrorKind::Unsupported,
            "Windows DPAPI is only available on Windows",
        ))
    }

    pub fn unprotect(_: &[u8]) -> io::Result<Vec<u8>> {
        protect(&[])
    }
}

/// 用当前 Windows 用户的 DPAPI 密钥加密。
pub fn protect(data: &[u8]) -> std::io::Result<Vec<u8>> {
    imp::protect(data)
}

/// 解密 [`protect`] 在当前 Windows 用户下写出的密文。
pub fn unprotect(data: &[u8]) -> std::io::Result<Vec<u8>> {
    imp::unprotect(data)
}
