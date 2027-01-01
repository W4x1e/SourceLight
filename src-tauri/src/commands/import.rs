//! Importing from a card or a folder, and the shoots an import makes.

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Emitter, Manager, State};

use super::common::{count, err};
use crate::models::{ScanProgress, Shoot};
use crate::{db, hardware, ingest, AppState};

/// Camera cards plugged in now — volumes with a `DCIM` folder.
#[tauri::command(async)]
#[specta::specta]
pub(crate) fn import_sources() -> Vec<ingest::ImportSource> {
    ingest::sources()
}

/// The library's photo files by quick hash, to tell which of a card's are
/// already imported.
///
/// Only copies that are there and are not on `source` itself count: a photo
/// skipped as already imported is one the report calls safe to format, and a
/// row whose file has gone, or that is the card's own file (a card added to
/// the library in place), is no copy at all. Nor is one in the backup folder,
/// when that is in the library too: it is the second copy, not the first.
struct LibraryCopies(HashMap<String, Vec<(PathBuf, Option<i64>)>>);

impl LibraryCopies {
    fn read(
        conn: &rusqlite::Connection,
        source: &Path,
        backup: Option<&Path>,
    ) -> anyhow::Result<Self> {
        let mut stmt =
            conn.prepare("SELECT file_hash, path, file_size FROM photos WHERE variant = 0")?;
        let rows = stmt.query_map([], |r| {
            Ok((r.get(0)?, PathBuf::from(r.get::<_, String>(1)?), r.get(2)?))
        })?;
        let mut copies: HashMap<String, Vec<(PathBuf, Option<i64>)>> = HashMap::new();
        for row in rows {
            let (hash, path, size): (String, PathBuf, Option<i64>) = row?;
            if !path.starts_with(source) && backup.is_none_or(|b| !path.starts_with(b)) {
                copies.entry(hash).or_default().push((path, size));
            }
        }
        Ok(Self(copies))
    }

    /// The photo with this quick hash that is on a drive now, whole. Asked of
    /// the drive, not the catalogue: its missing marks are as old as the last
    /// scan, and a folder deleted or a drive unplugged since still read as a
    /// copy, on which the report said the card could be formatted.
    fn find(&self, hash: &str) -> Option<PathBuf> {
        let there = |(path, size): &&(PathBuf, Option<i64>)| {
            std::fs::metadata(path).is_ok_and(|md| {
                // A size below zero is a mark, not a size (`db::REDERIVE`).
                md.is_file() && size.is_none_or(|s| s < 0 || s as u64 == md.len())
            })
        };
        let copies = self.0.get(hash)?;
        copies.iter().find(there).map(|(path, _)| path.clone())
    }

    fn has(&self, hash: &str) -> bool {
        self.find(hash).is_some()
    }
}

/// What importing from `source` would copy, by day, and what is already in
/// the library.
#[tauri::command]
#[specta::specta]
pub(crate) async fn import_preview(
    state: State<'_, AppState>,
    source: String,
) -> Result<ingest::ImportPreview, String> {
    let known = LibraryCopies::read(&state.conn()?, Path::new(&source), None).map_err(err)?;
    tauri::async_runtime::spawn_blocking(move || {
        let plan = ingest::plan(Path::new(&source)).map_err(err)?;
        Ok(ingest::preview(&plan, &|h| known.has(h)))
    })
    .await
    .map_err(err)?
}

/// Copies a card into a library folder (and a backup, if asked), verified,
/// skipping what the library already has. Progress on `import-progress`,
/// cancellable as the `import` job. The destination is added to the library
/// if it is not already in it; the caller then scans the folders returned.
#[tauri::command]
#[specta::specta]
pub(crate) async fn import_run(
    app: AppHandle,
    state: State<'_, AppState>,
    options: ingest::ImportOptions,
) -> Result<ingest::ImportOutcome, String> {
    {
        let mut conn = state.conn()?;
        if db::folder_id_for(&conn, &options.destination)
            .map_err(err)?
            .is_none()
        {
            db::add_library_folder(&mut conn, &options.destination).map_err(err)?;
        }
    }
    let dest = options.destination.clone();
    let backup = options.backup.clone().filter(|b| !b.trim().is_empty());
    // Not when the library folder is inside it: every photo is, then.
    let apart = backup
        .as_deref()
        .map(Path::new)
        .filter(|b| !Path::new(&dest).starts_with(b));
    let known =
        LibraryCopies::read(&state.conn()?, Path::new(&options.source), apart).map_err(err)?;
    let plan = ingest::plan(Path::new(&options.source)).map_err(err)?;
    let (bytes, backup_bytes) = {
        let wanted = ingest::wanted(&options, &plan);
        (
            ingest::bytes_of(
                wanted
                    .iter()
                    .copied()
                    .filter(|f| !ingest::already_have(f, &|h| known.has(h))),
            ),
            // The backup gets the ones the library already has too.
            backup
                .as_deref()
                .map_or(0, |b| ingest::backup_bytes(&options, &wanted, Path::new(b))),
        )
    };
    // Refused up front, not discovered at 90% of a card — the backup
    // too, which used to fill and fail every later frame.
    let ensure_space = |dir: &str, bytes: u64, what: &str| match bytes {
        // Nothing to write, however full the drive.
        0 => Ok(()),
        _ => hardware::ensure_space(Path::new(dir), bytes, what).map_err(err),
    };
    ensure_space(&dest, bytes, "the import")?;
    if let Some(b) = &backup {
        if !Path::new(b).is_dir() {
            return Err(format!(
                "The backup folder {b} isn't there. Connect its drive, or choose another."
            ));
        }
        // Each photo would be found there already, and called backed up.
        if same_file::is_same_file(b, &dest).unwrap_or(false) {
            return Err(
                "The backup folder is the folder you're importing into. Choose one on another drive."
                    .into(),
            );
        }
        ensure_space(b, backup_bytes, "the backup copy")?;
    }
    let cancel = state.jobs.start("import");
    let emitter = app.clone();
    let shoot_app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let out = ingest::run(
            &options,
            &plan,
            &|h| known.find(h),
            &cancel,
            |done, total| {
                let _ = emitter.emit(
                    "import-progress",
                    ScanProgress {
                        phase: "import".into(),
                        current: count(done),
                        total: count(total),
                        message: "Importing".into(),
                    },
                );
            },
        );
        let _ = emitter.emit(
            "import-progress",
            ScanProgress {
                phase: "done".into(),
                current: 0,
                total: 0,
                message: String::new(),
            },
        );
        // Kept past the dialog: the shoot's line goes on saying what did not
        // make it.
        let mut out = out;
        if let Ok(o) = &mut out {
            let state = shoot_app.state::<AppState>();
            let remembered = state
                .conn()
                .map_err(anyhow::Error::msg)
                .and_then(|mut conn| remember(&mut conn, &options, backup.as_deref(), &plan, o));
            match remembered {
                Ok(id) => o.shoot_id = id,
                Err(e) => eprintln!("the import was not remembered as a shoot: {e:#}"),
            }
        }
        out.map_err(err)
    })
    .await
    .map_err(err)?
}

/// Remembers an import as a shoot, under its job name, with what did not make
/// it, and returns the shoot. One that adds to a shoot (a retry, "Import the
/// rest") settles only what it did of what that shoot was waiting for. None
/// for an import that copied nothing.
fn remember(
    conn: &mut rusqlite::Connection,
    options: &ingest::ImportOptions,
    backup: Option<&str>,
    plan: &ingest::Plan,
    out: &ingest::ImportOutcome,
) -> anyhow::Result<Option<i32>> {
    let id = match options.shoot_id {
        Some(id) => {
            db::add_shoot_files(conn, id, &out.copied_paths)?;
            id
        }
        None if out.copied_paths.is_empty() => return Ok(None),
        None => {
            let name = if options.job.trim().is_empty() {
                format!(
                    "Card import, {}",
                    crate::clock::local_now().strftime("%-d %b %Y")
                )
            } else {
                options.job.trim().to_string()
            };
            db::create_shoot(
                conn,
                &name,
                &options.source,
                &options.destination,
                &out.copied_paths,
            )?
        }
    };
    if let Some(b) = backup {
        db::set_shoot_backup(conn, id, b)?;
    }
    let earlier = db::shoot_left(conn, id)?;
    let missing = ingest::still_on_card(options, plan, out, &earlier);
    // By the shoot's own backup: a copy on another drive is not on that one,
    // and nor is a photo imported without a backup this time.
    let mut unbacked: std::collections::BTreeSet<String> = earlier.unbacked.into_iter().collect();
    if backup == earlier.backup.as_deref() {
        for path in &out.backed_up_paths {
            unbacked.remove(path);
        }
    } else if backup.is_none() {
        unbacked.extend(out.copied_paths.iter().cloned());
    }
    unbacked.extend(out.unbacked_paths.iter().cloned());
    let unbacked: Vec<String> = unbacked.into_iter().collect();
    db::set_shoot_left(conn, id, &missing, &unbacked, earlier.unnamed)?;
    Ok(Some(id))
}

/// Copies a shoot's photos to its backup folder where the import could not:
/// the drive filled up, or was unplugged. From the library copies, so
/// the card is no longer needed. Progress on `import-progress`, cancellable as
/// the `import` job.
#[tauri::command]
#[specta::specta]
pub(crate) async fn finish_shoot_backup(
    app: AppHandle,
    state: State<'_, AppState>,
    id: i32,
) -> Result<ingest::BackupOutcome, String> {
    let (destination, backup, paths) = {
        let conn = state.conn()?;
        db::shoot_backup_plan(&conn, id).map_err(err)?
    };
    let backup = backup.ok_or("This shoot was imported without a backup copy.")?;
    if !Path::new(&backup).is_dir() {
        return Err(format!(
            "The backup folder {backup} isn't there. Connect its drive and try again."
        ));
    }
    let bytes = ingest::finish_backup_bytes(Path::new(&destination), Path::new(&backup), &paths);
    if bytes > 0 {
        hardware::ensure_space(Path::new(&backup), bytes, "the backup copy").map_err(err)?;
    }
    let cancel = state.jobs.start("import");
    let emitter = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let out = ingest::finish_backup(
            Path::new(&destination),
            Path::new(&backup),
            &paths,
            &cancel,
            |done, total| {
                let _ = emitter.emit(
                    "import-progress",
                    ScanProgress {
                        phase: "import".into(),
                        current: count(done),
                        total: count(total),
                        message: "Backing up".into(),
                    },
                );
            },
        );
        let _ = emitter.emit(
            "import-progress",
            ScanProgress {
                phase: "done".into(),
                current: 0,
                total: 0,
                message: String::new(),
            },
        );
        let state = app.state::<AppState>();
        let conn = state.conn()?;
        let unbacked: Vec<String> = out.failed.iter().map(|p| p.path.clone()).collect();
        db::set_shoot_unbacked(&conn, id, &unbacked).map_err(err)?;
        Ok(out)
    })
    .await
    .map_err(err)?
}

/// The most recent card imports, with how far along each is.
#[tauri::command]
#[specta::specta]
pub(crate) fn list_shoots(state: State<'_, AppState>) -> Result<Vec<Shoot>, String> {
    let conn = state.conn()?;
    db::list_shoots(&conn, 12).map_err(err)
}

/// Forgets a shoot; its photos stay in the library.
#[tauri::command]
#[specta::specta]
pub(crate) fn delete_shoot(state: State<'_, AppState>, id: i32) -> Result<(), String> {
    let conn = state.conn()?;
    db::delete_shoot(&conn, id).map_err(err)
}

#[cfg(test)]
mod tests {
    use super::*;

    /// The catalogue still lists a photo whose file went since the last scan:
    /// that is no copy, and the card may hold the only one.
    #[test]
    fn only_a_file_still_there_counts_as_imported() {
        let dir = crate::test_support::Scratch::new("library-copies");
        let conn = db::open_memory().unwrap();
        for (name, size) in [("whole", 4), ("cut", 9), ("gone", 4)] {
            let path = dir.join(format!("{name}.ARW"));
            if name != "gone" {
                std::fs::write(&path, "four").unwrap();
            }
            conn.execute(
                "INSERT INTO photos (path, filename, file_hash, file_size, indexed_at)
                 VALUES (?1, 'f.arw', ?2, ?3, '2026-01-01')",
                rusqlite::params![path.to_string_lossy(), name, size],
            )
            .unwrap();
        }
        let copies = LibraryCopies::read(&conn, Path::new("E:/DCIM"), None).unwrap();
        assert!(copies.has("whole"));
        assert!(!copies.has("cut"));
        assert!(!copies.has("gone"));
        let backup = LibraryCopies::read(&conn, Path::new("E:/DCIM"), Some(&dir)).unwrap();
        assert!(!backup.has("whole"), "the backup is no copy in the library");
        let card = LibraryCopies::read(&conn, &dir, None).unwrap();
        assert!(!card.has("whole"), "the card's own file is no copy of it");
    }

    /// Imports `dcim` into `lib` as the command does, short of its events.
    fn import(
        conn: &mut rusqlite::Connection,
        dcim: &Path,
        lib: &Path,
        backup: Option<&Path>,
        shoot_id: Option<i32>,
    ) -> (ingest::ImportOutcome, Option<i32>) {
        let options = ingest::ImportOptions {
            source: dcim.to_string_lossy().to_string(),
            destination: lib.to_string_lossy().to_string(),
            folders: String::new(),
            rename: String::new(),
            job: String::new(),
            backup: backup.map(|b| b.to_string_lossy().to_string()),
            only: None,
            shoot_id,
        };
        let known = LibraryCopies::read(conn, dcim, backup).unwrap();
        let plan = ingest::plan(dcim).unwrap();
        let cancel = crate::jobs::Jobs::default().start("import");
        let find = |h: &str| known.find(h);
        let out = ingest::run(&options, &plan, &find, &cancel, |_, _| {}).unwrap();
        let id = remember(conn, &options, options.backup.as_deref(), &plan, &out).unwrap();
        for path in &out.copied_paths {
            conn.execute(
                "INSERT OR IGNORE INTO photos (path, filename, file_hash, indexed_at)
                 VALUES (?1, 'f.arw', ?2, '2026-01-01')",
                rusqlite::params![path, crate::scan::quick_hash(Path::new(path)).unwrap()],
            )
            .unwrap();
        }
        (out, id)
    }

    fn write(dir: &Path, names: &[&str]) -> PathBuf {
        let dcim = dir.join("DCIM");
        std::fs::create_dir_all(&dcim).unwrap();
        for name in names {
            std::fs::write(dcim.join(name), format!("{} {name}", dir.display())).unwrap();
        }
        dcim
    }

    /// "Import the rest" with the wrong card in: its photos come in, and the
    /// shoot still waits for the first card's, a raw's JPEG among them.
    #[test]
    fn another_card_does_not_settle_what_the_first_one_left() {
        let dir = crate::test_support::Scratch::new("shoot-two-cards");
        let mut conn = db::open_memory().unwrap();
        let lib = dir.join("lib");
        let one = write(&dir.join("one"), &["A1.ARW", "A2.ARW", "A2.JPG"]);
        let two = write(&dir.join("two"), &["B1.ARW"]);
        // A folder where the JPEG goes, and so no copying it.
        let in_the_way = lib.join("A2.JPG.part");
        std::fs::create_dir_all(&in_the_way).unwrap();
        let (out, id) = import(&mut conn, &one, &lib, None, None);
        assert_eq!((out.copied, out.failed.len()), (1, 1));
        let waiting = |conn: &rusqlite::Connection| db::list_shoots(conn, 9).unwrap()[0].not_copied;
        assert_eq!(waiting(&conn), 1);

        let (out, _) = import(&mut conn, &two, &lib, None, id);
        assert_eq!((out.copied, out.failed.len()), (1, 0));
        assert_eq!(waiting(&conn), 1, "the first card's");

        std::fs::remove_dir(&in_the_way).unwrap();
        let (out, _) = import(&mut conn, &one, &lib, None, id);
        assert_eq!((out.copied, out.skipped), (1, 1), "the JPEG, and no more");
        assert!(lib.join("A2.JPG").is_file());
        assert_eq!(waiting(&conn), 0);
    }

    /// Photos the library had before the import and the backup hasn't: the
    /// shoot counts them, and finishing its backup from its line copies them.
    #[test]
    fn a_shoots_backup_covers_photos_the_library_had() {
        let dir = crate::test_support::Scratch::new("shoot-held");
        let mut conn = db::open_memory().unwrap();
        let (older, lib) = (dir.join("older"), dir.join("lib"));
        let card = write(&dir.join("card"), &["A1.ARW"]);
        import(&mut conn, &card, &older, None, None);
        write(&dir.join("card"), &["A2.ARW"]);
        // A file where the backup folder should be: every copy to it fails.
        let backup = dir.join("backup");
        std::fs::write(&backup, "not a folder").unwrap();
        let (_, id) = import(&mut conn, &card, &lib, Some(&backup), None);
        let shoot = db::list_shoots(&conn, 9).unwrap().remove(0);
        assert_eq!((shoot.photos, shoot.not_backed_up), (1, 2));

        std::fs::remove_file(&backup).unwrap();
        std::fs::create_dir_all(&backup).unwrap();
        let (to, _, paths) = db::shoot_backup_plan(&conn, id.unwrap()).unwrap();
        let cancel = crate::jobs::Jobs::default().start("import");
        let out = ingest::finish_backup(Path::new(&to), &backup, &paths, &cancel, |_, _| {});
        assert_eq!((out.backed_up, out.failed.len()), (2, 0));
        assert!(backup.join("A2.ARW").is_file());
        assert!(backup.join("older").join("A1.ARW").is_file());
    }
}
