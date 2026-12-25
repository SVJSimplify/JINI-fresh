//! The plain setup travels at the end of this program: its bytes, then a small note about it, then where the note starts.
//! A download that broke off has no note, and is told apart from a whole one that way.
use serde::{Deserialize, Serialize};
use std::fs::File;
use std::io::{self, Read, Seek, SeekFrom, Write};
use std::path::Path;

const MARK: &[u8; 8] = b"JINIPAK1";

#[derive(Serialize, Deserialize, Clone, Debug, PartialEq)]
pub struct Note {
    pub version: String,
    /// Length of the plain setup in bytes.
    pub size: u64,
    /// What it takes on the disk once it is unpacked.
    pub unpacked: u64,
}

pub fn read_note(exe: &Path) -> io::Result<Note> {
    let mut f = File::open(exe)?;
    let end = f.metadata()?.len();
    let bad = || io::Error::new(io::ErrorKind::InvalidData, "no payload");
    if end < 16 {
        return Err(bad());
    }
    f.seek(SeekFrom::Start(end - 16))?;
    let mut tail = [0u8; 16];
    f.read_exact(&mut tail)?;
    let len = u64::from_le_bytes(tail[..8].try_into().map_err(|_| bad())?);
    if &tail[8..] != MARK || len > 4096 || len + 16 > end {
        return Err(bad());
    }
    f.seek(SeekFrom::Start(end - 16 - len))?;
    let mut text = vec![0u8; len as usize];
    f.read_exact(&mut text)?;
    let n: Note = serde_json::from_slice(&text).map_err(|_| bad())?;
    if n.size + len + 16 > end {
        return Err(bad());
    }
    Ok(n)
}

/// Writes the plain setup next to nothing else, and says how far it is.
pub fn unpack(exe: &Path, to: &Path, mut far: impl FnMut(u64)) -> io::Result<Note> {
    let n = read_note(exe)?;
    let mut f = File::open(exe)?;
    let end = f.metadata()?.len();
    f.seek(SeekFrom::Start(end - 16))?;
    let mut len = [0u8; 8];
    f.read_exact(&mut len)?;
    f.seek(SeekFrom::Start(end - 16 - u64::from_le_bytes(len) - n.size))?;
    let mut out = File::create(to)?;
    let mut buf = vec![0u8; 1 << 20];
    let mut left = n.size;
    while left > 0 {
        let k = f.read(&mut buf[..(left.min(1 << 20)) as usize])?;
        if k == 0 {
            return Err(io::ErrorKind::UnexpectedEof.into());
        }
        out.write_all(&buf[..k])?;
        left -= k as u64;
        far(n.size - left);
    }
    out.sync_all()?;
    Ok(n)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn made(cut: usize) -> std::path::PathBuf {
        let p = std::env::temp_dir().join(format!("jini-pay-{}-{cut}", std::process::id()));
        let body = vec![7u8; 3_000_000];
        let note = serde_json::to_vec(&Note { version: "0.1.9".into(), size: body.len() as u64, unpacked: 9 }).unwrap();
        let mut all = b"program".to_vec();
        all.extend(&body);
        all.extend(&note);
        all.extend((note.len() as u64).to_le_bytes());
        all.extend(MARK);
        all.truncate(all.len() - cut);
        std::fs::write(&p, all).unwrap();
        p
    }

    #[test]
    fn comes_out_as_it_went_in() {
        let p = made(0);
        let to = p.with_extension("out");
        let mut last = 0;
        let n = unpack(&p, &to, |b| last = b).unwrap();
        assert_eq!((n.version.as_str(), last), ("0.1.9", 3_000_000));
        assert_eq!(std::fs::read(&to).unwrap(), vec![7u8; 3_000_000]);
        let _ = (std::fs::remove_file(p), std::fs::remove_file(to));
    }

    #[test]
    fn a_download_that_broke_off_is_noticed() {
        let p = made(5);
        assert!(read_note(&p).is_err());
        let _ = std::fs::remove_file(p);
    }
}
