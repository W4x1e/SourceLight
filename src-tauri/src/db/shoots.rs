//! Shoots: card imports, with their files, backups and exports.

use super::*;

/// A shoot's photos, once scanned: an import's template goes on them.
pub fn shoot_photo_ids(conn: &Connection, shoot: i32) -> Result<Vec<i32>> {
    let mut stmt = conn.prepare(
        "SELECT id FROM photos WHERE variant = 0
            AND path IN (SELECT path FROM shoot_files WHERE shoot_id = ?1) ORDER BY id",
    )?;
    let rows = stmt.query_map(params![shoot], |r| r.get(0))?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

/// Remembers a card import as a shoot: its name, where it came from
/// and went, and the files it copied. Returns the shoot's id.
pub fn create_shoot(
    conn: &mut Connection,
    name: &str,
    source: &str,
    destination: &str,
    paths: &[String],
) -> Result<i32> {
    let tx = conn.transaction()?;
    tx.execute(
        "INSERT INTO shoots (name, source, destination, created_at) VALUES (?1, ?2, ?3, ?4)",
        params![
            name.trim(),
            source,
            destination,
            chrono::Utc::now().to_rfc3339()
        ],
    )?;
    let id = tx.last_insert_rowid() as i32;
    {
        let mut ins =
            tx.prepare("INSERT OR IGNORE INTO shoot_files (shoot_id, path) VALUES (?1, ?2)")?;
        for path in paths {
            ins.execute(params![id, path])?;
        }
    }
    tx.commit()?;
    Ok(id)
}

/// Adds files a retry copied to an existing shoot.
pub fn add_shoot_files(conn: &mut Connection, id: i32, paths: &[String]) -> Result<()> {
    let tx = conn.transaction()?;
    {
        let mut ins =
            tx.prepare("INSERT OR IGNORE INTO shoot_files (shoot_id, path) VALUES (?1, ?2)")?;
        for path in paths {
            ins.execute(params![id, path])?;
        }
    }
    tx.commit()?;
    Ok(())
}

/// Gives a shoot the folder its photos are backed up to, unless it has one.
pub fn set_shoot_backup(conn: &Connection, id: i32, backup: &str) -> Result<()> {
    conn.execute(
        "UPDATE shoots SET backup = COALESCE(backup, ?2) WHERE id = ?1",
        params![id, backup],
    )?;
    Ok(())
}

/// A file on a card that is not in the library.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct CardFile {
    pub path: String,
    /// Its quick hash; none for one that could not be read, or a folder.
    pub hash: Option<String>,
}

/// What a shoot's import could not do.
#[derive(Debug, Clone, Default)]
pub struct ShootLeft {
    /// The card it was imported from, or a folder of it.
    pub source: String,
    /// Where its backup goes, if it has one.
    pub backup: Option<String>,
    /// Card files not in the library.
    pub missing: Vec<CardFile>,
    /// Library photos not on the backup: the shoot's, or ones the library had
    /// before the import.
    pub unbacked: Vec<String>,
    /// How many more are not on the backup, of a shoot from before they were
    /// named.
    pub unnamed: u32,
}

/// What a shoot's import could not do, file by file.
pub fn shoot_left(conn: &Connection, id: i32) -> Result<ShootLeft> {
    let missing = conn
        .prepare("SELECT path, hash FROM shoot_missing WHERE shoot_id = ?1 ORDER BY path")?
        .query_map(params![id], |r| {
            Ok(CardFile {
                path: r.get(0)?,
                hash: r.get(1)?,
            })
        })?
        .collect::<rusqlite::Result<_>>()?;
    let unbacked: Vec<String> = conn
        .prepare("SELECT path FROM shoot_unbacked WHERE shoot_id = ?1 ORDER BY path")?
        .query_map(params![id], |r| r.get(0))?
        .collect::<rusqlite::Result<_>>()?;
    let (source, backup, count): (String, Option<String>, u32) = conn.query_row(
        "SELECT source, backup, not_backed_up FROM shoots WHERE id = ?1",
        params![id],
        |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
    )?;
    Ok(ShootLeft {
        source,
        backup,
        missing,
        unnamed: count.saturating_sub(unbacked.len() as u32),
        unbacked,
    })
}

/// Records what a shoot's import could not do, in place of what it had: see
/// [`ShootLeft`].
pub fn set_shoot_left(
    conn: &mut Connection,
    id: i32,
    missing: &[CardFile],
    unbacked: &[String],
    unnamed: u32,
) -> Result<()> {
    let tx = conn.transaction()?;
    forget_left(&tx, id)?;
    for f in missing {
        tx.prepare_cached(
            "INSERT OR IGNORE INTO shoot_missing (shoot_id, path, hash) VALUES (?1, ?2, ?3)",
        )?
        .execute(params![id, f.path, f.hash])?;
    }
    for path in unbacked {
        tx.prepare_cached("INSERT OR IGNORE INTO shoot_unbacked (shoot_id, path) VALUES (?1, ?2)")?
            .execute(params![id, path])?;
    }
    tx.execute(
        "UPDATE shoots SET
            not_copied = (SELECT COUNT(*) FROM shoot_missing WHERE shoot_id = ?1),
            not_backed_up = ?2 + (SELECT COUNT(*) FROM shoot_unbacked WHERE shoot_id = ?1)
          WHERE id = ?1",
        params![id, unnamed],
    )?;
    tx.commit()?;
    Ok(())
}

/// Records which photos are not on a shoot's backup now that it was finished.
pub fn set_shoot_unbacked(conn: &Connection, id: i32, unbacked: &[String]) -> Result<()> {
    let tx = conn.unchecked_transaction()?;
    tx.execute(
        "DELETE FROM shoot_unbacked WHERE shoot_id = ?1",
        params![id],
    )?;
    for path in unbacked {
        tx.prepare_cached("INSERT OR IGNORE INTO shoot_unbacked (shoot_id, path) VALUES (?1, ?2)")?
            .execute(params![id, path])?;
    }
    tx.execute(
        "UPDATE shoots SET not_backed_up = ?2 WHERE id = ?1",
        params![id, unbacked.len() as u32],
    )?;
    tx.commit()?;
    Ok(())
}

fn forget_left(conn: &Connection, id: i32) -> Result<()> {
    conn.execute("DELETE FROM shoot_missing WHERE shoot_id = ?1", params![id])?;
    conn.execute(
        "DELETE FROM shoot_unbacked WHERE shoot_id = ?1",
        params![id],
    )?;
    Ok(())
}

/// What finishing a shoot's backup needs: where it was imported to, its
/// backup folder if it had one, its files, and the photos the library had
/// before it that the backup still lacks. A photo binned since is left out, neither
/// in the catalogue nor on the drive: there is nothing to copy, and it kept the shoot at "not backed up" however often it was finished.
pub fn shoot_backup_plan(
    conn: &Connection,
    id: i32,
) -> Result<(String, Option<String>, Vec<String>)> {
    let (destination, backup) = conn.query_row(
        "SELECT destination, backup FROM shoots WHERE id = ?1",
        params![id],
        |r| Ok((r.get::<_, String>(0)?, r.get::<_, Option<String>>(1)?)),
    )?;
    let mut stmt = conn.prepare(
        "SELECT path, EXISTS (SELECT 1 FROM photos p WHERE p.path = f.path)
           FROM (SELECT path FROM shoot_files WHERE shoot_id = ?1
                 UNION SELECT path FROM shoot_unbacked WHERE shoot_id = ?1) f
          ORDER BY path",
    )?;
    let paths = stmt
        .query_map(params![id], |r| Ok((r.get(0)?, r.get(1)?)))?
        .collect::<rusqlite::Result<Vec<(String, bool)>>>()?
        .into_iter()
        .filter(|(path, catalogued)| *catalogued || Path::new(path).exists())
        .map(|(path, _)| path)
        .collect();
    Ok((destination, backup, paths))
}

/// Forgets a shoot; its photos stay in the library.
pub fn delete_shoot(conn: &Connection, id: i32) -> Result<()> {
    conn.execute("DELETE FROM shoot_files WHERE shoot_id = ?1", params![id])?;
    forget_left(conn, id)?;
    conn.execute("DELETE FROM shoots WHERE id = ?1", params![id])?;
    Ok(())
}

/// Records that these photos were written out.
pub fn record_exports(conn: &Connection, photo_ids: &[i32]) -> Result<()> {
    let now = chrono::Utc::now().to_rfc3339();
    let mut ins = conn.prepare("INSERT INTO exports (photo_id, exported_at) VALUES (?1, ?2)")?;
    for id in photo_ids {
        ins.execute(params![id, now])?;
    }
    Ok(())
}

/// The most recent shoots, newest first, each with how far along it is.
pub fn list_shoots(conn: &Connection, limit: u32) -> Result<Vec<crate::models::Shoot>> {
    let mut stmt = conn.prepare(
        "SELECT s.id, s.name, s.created_at, s.not_copied, s.not_backed_up,
                COUNT(p.id),
                COALESCE(SUM(p.rating > 0 OR p.flag != 0), 0),
                COALESCE(SUM(p.flag = 1), 0),
                COALESCE(SUM(p.flag = 1 AND p.develop_settings IS NOT NULL), 0),
                COALESCE(SUM(p.flag = 1 AND EXISTS (SELECT 1 FROM exports e WHERE e.photo_id = p.id)), 0)
           FROM shoots s
           LEFT JOIN shoot_files sf ON sf.shoot_id = s.id
           LEFT JOIN photos p ON p.path = sf.path AND p.variant = 0
          GROUP BY s.id
          ORDER BY s.created_at DESC, s.id DESC
          LIMIT ?1",
    )?;
    let rows = stmt.query_map(params![limit], |r| {
        Ok(crate::models::Shoot {
            id: r.get(0)?,
            name: r.get(1)?,
            created_at: r.get(2)?,
            not_copied: r.get(3)?,
            not_backed_up: r.get(4)?,
            photos: r.get(5)?,
            judged: r.get(6)?,
            picks: r.get(7)?,
            edited_picks: r.get(8)?,
            exported_picks: r.get(9)?,
        })
    })?;
    Ok(rows.collect::<rusqlite::Result<Vec<_>>>()?)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::testing::*;

    /// A card import remembered as a shoot: its photos found by path,
    /// counted along the way from judged to exported, and filtered to — a
    /// copy with its original.
    #[test]
    fn a_shoot_counts_its_way_from_import_to_export() {
        let mut conn = open_memory().unwrap();
        conn.execute_batch(
            "INSERT INTO photos (id, path, filename, file_hash, indexed_at, rating, flag)
             VALUES (1, 'D:/Shoot/a.arw', 'a.arw', 'h1', 'now', 0, 1),
                    (2, 'D:/Shoot/b.arw', 'b.arw', 'h2', 'now', 3, 0),
                    (3, 'D:/Shoot/c.arw', 'c.arw', 'h3', 'now', 0, 0),
                    (4, 'D:/Other/d.arw', 'd.arw', 'h4', 'now', 0, 1);
             UPDATE photos SET develop_settings = '{}' WHERE id = 1;",
        )
        .unwrap();
        let paths: Vec<String> = ["a", "b", "c", "gone"]
            .iter()
            .map(|n| format!("D:/Shoot/{n}.arw"))
            .collect();
        let id = create_shoot(&mut conn, "Smith wedding", "E:/", "D:/Shoot", &paths).unwrap();
        let copy = create_variant(&mut conn, 1, None).unwrap();

        let shoot = |conn: &Connection| list_shoots(conn, 10).unwrap().into_iter().next().unwrap();
        let s = shoot(&conn);
        assert_eq!(
            (
                s.name.as_str(),
                s.photos,
                s.judged,
                s.picks,
                s.edited_picks,
                s.exported_picks
            ),
            ("Smith wedding", 3, 2, 1, 1, 0)
        );
        record_exports(&conn, &[1]).unwrap();
        assert_eq!(shoot(&conn).exported_picks, 1);

        // What its import could not do stays on it, and finishing the backup
        // is given the photo the library had before the import too.
        assert_eq!((s.not_copied, s.not_backed_up), (0, 0));
        set_shoot_backup(&conn, id, "F:/Backup").unwrap();
        set_shoot_backup(&conn, id, "G:/Another").unwrap();
        let on_card = CardFile {
            path: "E:/DCIM/x.arw".into(),
            hash: None,
        };
        let held = ["D:/Other/d.arw".to_string()];
        set_shoot_left(&mut conn, id, &[on_card], &held, 11).unwrap();
        let s = shoot(&conn);
        assert_eq!((s.not_copied, s.not_backed_up), (1, 12));
        let (dest, backup, files) = shoot_backup_plan(&conn, id).unwrap();
        assert_eq!(
            (dest.as_str(), backup.as_deref(), files.len()),
            ("D:/Shoot", Some("F:/Backup"), 4),
            "binned photos left out: {files:?}"
        );
        assert!(files.contains(&held[0]));
        set_shoot_unbacked(&conn, id, &[]).unwrap();
        let s = shoot(&conn);
        assert_eq!((s.not_copied, s.not_backed_up), (1, 0));

        let mut only = ids(
            &conn,
            &PhotoFilter {
                shoot_id: Some(id),
                ..Default::default()
            },
        );
        only.sort();
        assert_eq!(only, vec![1, 2, 3, copy]);

        delete_shoot(&conn, id).unwrap();
        assert!(list_shoots(&conn, 10).unwrap().is_empty());
        assert!(get_photo(&conn, 1).unwrap().is_some(), "the photos stay");
    }
}
