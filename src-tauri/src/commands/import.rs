//! Importing from a card or a folder, and the shoots an import makes.

use std::cell::RefCell;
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

/// The library's copies by quick hash, to tell which files are already
/// imported.
///
/// Only copies that are there and are not on `source` itself count: a photo
/// skipped as already imported is one the report calls safe to format, and a
/// row whose file has gone, or that is the card's own file (a card added to
/// the library in place), is no copy at all.
///
/// The catalogue's word is not enough for that. Its `missing` mark is only as
/// new as the last scan, and a folder on an unplugged drive is not scanned at
/// all, so its photos stay marked as there. Each match is looked for on disk
/// before it counts, once per hash.
struct LibraryCopies {
    /// Where each hash is, with the size the last scan saw.
    paths: HashMap<String, Vec<(PathBuf, Option<i64>)>>,
    checked: RefCell<HashMap<String, bool>>,
}

impl LibraryCopies {
    fn read(conn: &rusqlite::Connection, source: &Path) -> Result<Self, String> {
        let mut stmt = conn
            .prepare(
                "SELECT file_hash, path, file_size FROM photos WHERE variant = 0 AND missing = 0",
            )
            .map_err(err)?;
        let mut paths: HashMap<String, Vec<(PathBuf, Option<i64>)>> = HashMap::new();
        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    PathBuf::from(r.get::<_, String>(1)?),
                    r.get::<_, Option<i64>>(2)?,
                ))
            })
            .map_err(err)?;
        for (hash, path, size) in rows.filter_map(|r| r.ok()) {
            if !path.starts_with(source) {
                paths.entry(hash).or_default().push((path, size));
            }
        }
        Ok(Self {
            paths,
            checked: RefCell::default(),
        })
    }

    /// Adds the copies the catalogue doesn't list: a TIFF or PNG beside a raw
    /// of its name, found beside the raw's own copy. Without it, every import
    /// of the same source called the file new and copied it again.
    fn beside_raws(&mut self, plan: &ingest::Plan) {
        for file in &plan.files {
            let (Some(raw), Some(ext)) = (&file.beside, file.src.extension()) else {
                continue;
            };
            let raws = ingest::hashes_forgiving_the_clock(raw);
            let own = ingest::hashes_forgiving_the_clock(&file.src);
            let copy = raws
                .iter()
                .filter_map(|hash| self.paths.get(hash))
                .flatten()
                .map(|(path, _)| path.with_extension(ext))
                .find(|copy| {
                    std::fs::metadata(copy).is_ok_and(|md| md.is_file() && md.len() == file.size)
                        && crate::scan::quick_hash(copy).is_ok_and(|h| own.contains(&h))
                });
            if let Some(copy) = copy {
                self.paths
                    .entry(file.hash.clone())
                    .or_default()
                    .push((copy, None));
            }
        }
    }

    /// Whether the library holds a file with this hash, on disk now.
    fn has(&self, hash: &str) -> bool {
        let Some(paths) = self.paths.get(hash) else {
            return false;
        };
        if let Some(&there) = self.checked.borrow().get(hash) {
            return there;
        }
        let there = paths.iter().any(|(path, size)| {
            std::fs::metadata(path).is_ok_and(|md| {
                // A size that is not the one scanned is a file saved over since.
                // Sizes never recorded, or `db::REDERIVE`, say nothing.
                md.is_file()
                    && size
                        .filter(|s| *s >= 0)
                        .is_none_or(|s| s as u64 == md.len())
            })
        });
        self.checked.borrow_mut().insert(hash.to_string(), there);
        there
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
    let mut known = LibraryCopies::read(&state.conn()?, Path::new(&source))?;
    tauri::async_runtime::spawn_blocking(move || {
        let plan = ingest::plan(Path::new(&source)).map_err(err)?;
        known.beside_raws(&plan);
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
    let mut known = LibraryCopies::read(&state.conn()?, Path::new(&options.source))?;
    let dest = options.destination.clone();
    let plan = ingest::plan(Path::new(&options.source)).map_err(err)?;
    known.beside_raws(&plan);
    let (bytes, backup_bytes) = {
        let only: Option<std::collections::HashSet<&str>> = options
            .only
            .as_ref()
            .map(|o| o.iter().map(String::as_str).collect());
        let wanted: Vec<&ingest::PlannedFile> = plan
            .files
            .iter()
            .filter(|f| {
                only.as_ref()
                    .is_none_or(|o| o.contains(f.src.to_string_lossy().as_ref()))
            })
            .collect();
        (
            ingest::bytes_of(
                wanted
                    .iter()
                    .copied()
                    .filter(|f| !ingest::already_have(f, &|h| known.has(h))),
            ),
            // The backup gets the ones the library already has too.
            ingest::bytes_of(wanted.iter().copied()),
        )
    };
    // Refused up front, not discovered at 90% of a card — the backup
    // too, which used to fill and fail every later frame.
    hardware::ensure_space(Path::new(&dest), bytes, "the import").map_err(err)?;
    let backup = options.backup.clone().filter(|b| !b.trim().is_empty());
    if let Some(b) = &backup {
        if !Path::new(b).is_dir() {
            return Err(format!(
                "The backup folder {b} isn't there. Connect its drive, or choose another."
            ));
        }
        hardware::ensure_space(Path::new(b), backup_bytes, "the backup copy").map_err(err)?;
    }
    let cancel = state.jobs.start("import");
    let emitter = app.clone();
    let shoot_app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let out = ingest::run(
            &options,
            &plan,
            &|h| known.has(h),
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
        // Remember the import as a shoot, under its job name, with
        // what did not make it: the shoot's line keeps saying so after
        // the dialog is closed. A retry adds to the shoot it is retrying.
        let mut out = out;
        if let Ok(o) = &mut out {
            let not_copied = (o.failed.len() + o.unreadable.len() + o.not_reached.len()) as u32;
            let state = shoot_app.state::<AppState>();
            let remembered = state
                .conn()
                .map_err(anyhow::Error::msg)
                .and_then(|mut conn| {
                    let id = match options.shoot_id {
                        Some(id) => {
                            db::add_shoot_files(&mut conn, id, &o.copied_paths)?;
                            let (_, earlier) = db::shoot_report(&conn, id)?;
                            let not_backed_up = earlier + o.not_backed_up.len() as u32;
                            db::set_shoot_report(&conn, id, None, not_copied, not_backed_up)?;
                            Some(id)
                        }
                        None if !o.copied_paths.is_empty() => {
                            let name = if options.job.trim().is_empty() {
                                format!("Card import, {}", chrono::Local::now().format("%-d %b %Y"))
                            } else {
                                options.job.trim().to_string()
                            };
                            let id = db::create_shoot(
                                &mut conn,
                                &name,
                                &options.source,
                                &options.destination,
                                &o.copied_paths,
                            )?;
                            let not_backed_up = o.not_backed_up.len() as u32;
                            db::set_shoot_report(
                                &conn,
                                id,
                                backup.as_deref(),
                                not_copied,
                                not_backed_up,
                            )?;
                            Some(id)
                        }
                        None => None,
                    };
                    anyhow::Ok(id)
                });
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
    let bytes = paths
        .iter()
        .map(|p| std::fs::metadata(p).map(|m| m.len()).unwrap_or(0))
        .sum();
    hardware::ensure_space(Path::new(&backup), bytes, "the backup copy").map_err(err)?;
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
        let (not_copied, _) = db::shoot_report(&conn, id).map_err(err)?;
        let missing = paths.len() as u32 - out.backed_up;
        db::set_shoot_report(&conn, id, None, not_copied, missing).map_err(err)?;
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

    /// A photo the catalogue lists but the disk no longer has — its folder
    /// deleted, or its drive unplugged, since the last scan — is not a copy,
    /// so importing it again copies it instead of calling the card safe to
    /// format.
    #[test]
    fn only_a_copy_on_disk_counts_as_already_imported() {
        let dir = crate::test_support::Scratch::new("import-known");
        let conn = db::open_memory().unwrap();
        let add = |id: i32, name: &str, hash: &str, size: Option<i64>| {
            let path = dir.join(name);
            std::fs::write(&path, b"photo").unwrap();
            conn.execute(
                "INSERT INTO photos (id, path, filename, file_hash, indexed_at, file_size)
                 VALUES (?1, ?2, ?3, ?4, 'x', ?5)",
                rusqlite::params![id, path.to_string_lossy(), name, hash, size],
            )
            .unwrap();
            path
        };
        add(1, "here.arw", "here", Some(5));
        let gone = add(2, "gone.arw", "gone", Some(5));
        add(3, "saved-over.jpg", "changed", Some(9));
        add(4, "unstamped.arw", "unstamped", None);
        add(5, "rederive.arw", "rederive", Some(db::REDERIVE));
        std::fs::remove_file(&gone).unwrap();

        let known = LibraryCopies::read(&conn, Path::new("E:/DCIM")).unwrap();
        assert!(known.has("here"));
        assert!(!known.has("gone"));
        assert!(!known.has("changed"));
        assert!(known.has("unstamped"));
        assert!(known.has("rederive"));
        assert!(!known.has("never seen"));
        // The card's own files are no copy of themselves.
        let known = LibraryCopies::read(&conn, &dir).unwrap();
        assert!(!known.has("here"));
    }

    /// A TIFF beside a raw is hidden behind it, so the catalogue never lists
    /// it. It is known by lying beside the raw's copy, unchanged.
    #[test]
    fn a_tiff_beside_a_raw_is_imported_once() {
        let dir = crate::test_support::Scratch::new("import-beside");
        let (card, library) = (dir.join("card"), dir.join("library"));
        for d in [&card, &library] {
            std::fs::create_dir(d).unwrap();
        }
        for name in ["A.ARW", "A.tif"] {
            std::fs::write(card.join(name), name).unwrap();
        }
        let plan = ingest::plan(&card).unwrap();
        let conn = db::open_memory().unwrap();
        let known = || {
            let mut known = LibraryCopies::read(&conn, &card).unwrap();
            known.beside_raws(&plan);
            plan.files
                .iter()
                .map(|f| ingest::already_have(f, &|h| known.has(h)))
                .collect::<Vec<_>>()
        };
        assert_eq!(known(), [false, false]);

        for f in &plan.files {
            let to = library.join(f.src.file_name().unwrap());
            std::fs::copy(&f.src, &to).unwrap();
            // As a card shows it once the clocks have changed.
            let time = std::fs::metadata(&f.src).unwrap().modified().unwrap()
                - std::time::Duration::from_secs(3600);
            let file = std::fs::File::options().write(true).open(&to).unwrap();
            file.set_modified(time).unwrap();
        }
        let copy = library.join("A.ARW");
        conn.execute(
            "INSERT INTO photos (id, path, filename, file_hash, indexed_at, file_size)
             VALUES (1, ?1, 'A.ARW', ?2, 'x', 5)",
            rusqlite::params![
                copy.to_string_lossy(),
                crate::scan::quick_hash(&copy).unwrap()
            ],
        )
        .unwrap();
        assert_eq!(known(), [true, true]);

        std::fs::remove_file(library.join("A.tif")).unwrap();
        assert_eq!(known().iter().filter(|k| **k).count(), 1);
    }
}
