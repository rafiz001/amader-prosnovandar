use questionbank_core::{db, service};
use rusqlite::Connection;
use serde_json::{json, Value};

fn app() -> Connection {
    let conn = db::open_in_memory().expect("open memory db");
    db::run_migrations(&conn).expect("migrations");
    conn
}

fn call(conn: &mut Connection, op: &str, payload: Value) -> Value {
    service::call(conn, op, payload).unwrap_or_else(|e| panic!("{op} failed: {}", e.message))
}

#[test]
fn crud_generate_and_papers() {
    let mut conn = app();

    call(
        &mut conn,
        "institute.update",
        json!({ "name": "ঢাকা আদর্শ বিদ্যালয়", "location": "ঢাকা" }),
    );

    let class = call(
        &mut conn,
        "classes.create",
        json!({ "name": "দশম শ্রেণি", "description": "SSC" }),
    );
    let class_id = class["id"].as_i64().unwrap();

    let subject = call(
        &mut conn,
        "subjects.create",
        json!({ "class_id": class_id, "name": "গণিত", "code": "MATH-10" }),
    );
    let subject_id = subject["id"].as_i64().unwrap();
    assert_eq!(subject["type_count"], 3);

    let types = call(&mut conn, "types.list", json!({ "subject_id": subject_id }));
    let mcq = types
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["kind"] == "mcq")
        .unwrap()
        .clone();

    let chapter = call(
        &mut conn,
        "chapters.create",
        json!({ "subject_id": subject_id, "name": "বীজগণিত", "position": 1 }),
    );
    let chapter_id = chapter["id"].as_i64().unwrap();

    let question = call(
        &mut conn,
        "questions.create",
        json!({
            "subject_id": subject_id,
            "type_id": mcq["id"],
            "chapter_id": chapter_id,
            "text": "$x^2-5x+6=0$ এর বীজ কত?",
            "options": ["2, 3", "1, 6", "-2, -3", "0, 5"],
            "correct_option": 1,
            "marks": 1,
            "difficulty": "easy",
            "lang": "bn"
        }),
    );
    let question_id = question["id"].as_i64().unwrap();
    assert_eq!(question["answer"], "2, 3");
    assert_eq!(question["dir"], "ltr");

    let listed = call(
        &mut conn,
        "questions.list",
        json!({ "subject_id": subject_id, "q": "বীজ", "limit": 20 }),
    );
    assert_eq!(listed["total"], 1);
    assert_eq!(listed["items"][0]["id"], question_id);

    let paper = call(
        &mut conn,
        "generate",
        json!({
            "title": "মধ্যপরীক্ষা",
            "subject_id": subject_id,
            "question_ids": [question_id],
            "include_answers": true,
            "save": true
        }),
    );
    assert_eq!(paper["total_questions"], 1);
    assert_eq!(paper["include_answers"], true);
    assert_eq!(paper["answer_key"][0]["answer"], "2, 3");
    assert!(paper["questions"][0]["answer"].is_string());
    let paper_id = paper["id"].as_i64().unwrap();

    let papers = call(&mut conn, "papers.list", json!({}));
    assert_eq!(papers.as_array().unwrap().len(), 1);
    let saved = call(&mut conn, "papers.get", json!({ "id": paper_id }));
    assert_eq!(saved["title"], "মধ্যপরীক্ষা");

    let mut edited = paper.clone();
    edited["title"] = json!("সম্পাদিত প্রশ্নপত্র");
    edited["questions"][0]["text"] = json!("সম্পাদিত প্রশ্ন");
    call(
        &mut conn,
        "papers.update",
        json!({ "id": paper_id, "paper": edited }),
    );
    let stored = call(&mut conn, "papers.get", json!({ "id": paper_id }));
    assert_eq!(stored["title"], "সম্পাদিত প্রশ্নপত্র");
    assert_eq!(stored["questions"][0]["text"], "সম্পাদিত প্রশ্ন");
    let listed = call(&mut conn, "papers.list", json!({}));
    assert_eq!(listed[0]["title"], "সম্পাদিত প্রশ্নপত্র");

    call(&mut conn, "papers.delete", json!({ "id": paper_id }));
    assert_eq!(
        call(&mut conn, "papers.list", json!({}))
            .as_array()
            .unwrap()
            .len(),
        0
    );
}

#[test]
fn question_style_roundtrip_and_update_in_place() {
    let mut conn = app();
    let class = call(&mut conn, "classes.create", json!({ "name": "নবম" }));
    let class_id = class["id"].as_i64().unwrap();
    let subject = call(
        &mut conn,
        "subjects.create",
        json!({ "class_id": class_id, "name": "ইংরেজি" }),
    );
    let subject_id = subject["id"].as_i64().unwrap();
    let plain = call(&mut conn, "types.list", json!({ "subject_id": subject_id }))
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["kind"] == "text")
        .unwrap()
        .clone();

    let created = call(
        &mut conn,
        "questions.create",
        json!({
            "subject_id": subject_id,
            "type_id": plain["id"],
            "text": "Write a paragraph.",
            "font_pt": 14.0,
            "align": "justify"
        }),
    );
    let id = created["id"].as_i64().unwrap();
    assert_eq!(created["font_pt"], 14.0);
    assert_eq!(created["align"], "justify");

    let updated = call(
        &mut conn,
        "questions.update",
        json!({ "id": id, "text": "Write a short paragraph.", "font_pt": 9.5, "align": "center" }),
    );
    assert_eq!(updated["id"], id);
    assert_eq!(updated["font_pt"], 9.5);
    assert_eq!(updated["align"], "center");

    let listed = call(
        &mut conn,
        "questions.list",
        json!({ "subject_id": subject_id }),
    );
    assert_eq!(listed["total"], 1);
    assert_eq!(listed["items"][0]["font_pt"], 9.5);
    assert_eq!(listed["items"][0]["align"], "center");
}

#[test]
fn question_type_description_roundtrips_to_questions() {
    let mut conn = app();
    let class = call(&mut conn, "classes.create", json!({ "name": "নবম" }));
    let class_id = class["id"].as_i64().unwrap();
    let subject = call(
        &mut conn,
        "subjects.create",
        json!({ "class_id": class_id, "name": "বিজ্ঞান" }),
    );
    let subject_id = subject["id"].as_i64().unwrap();

    let created_type = call(
        &mut conn,
        "types.create",
        json!({
            "subject_id": subject_id,
            "name": "সৃজনশীল",
            "kind": "text",
            "description": "যেকোন ৩টি প্রশ্নের উত্তর করো।"
        }),
    );
    let type_id = created_type["id"].as_i64().unwrap();
    assert_eq!(created_type["description"], "যেকোন ৩টি প্রশ্নের উত্তর করো।");

    let question = call(
        &mut conn,
        "questions.create",
        json!({
            "subject_id": subject_id,
            "type_id": type_id,
            "text": "একটি প্রশ্ন"
        }),
    );
    assert_eq!(question["type_description"], "যেকোন ৩টি প্রশ্নের উত্তর করো।");

    let updated_type = call(
        &mut conn,
        "types.update",
        json!({
            "id": type_id,
            "description": "যেকোন ২টি প্রশ্নের উত্তর করো।"
        }),
    );
    assert_eq!(updated_type["description"], "যেকোন ২টি প্রশ্নের উত্তর করো।");

    let listed = call(
        &mut conn,
        "questions.list",
        json!({ "subject_id": subject_id }),
    );
    assert_eq!(listed["total"], 1);
    assert_eq!(
        listed["items"][0]["type_description"],
        "যেকোন ২টি প্রশ্নের উত্তর করো।"
    );
}

#[test]
fn ai_json_import_can_target_type_chapter_and_instruction() {
    use base64::Engine;

    let mut conn = app();
    let class = call(&mut conn, "classes.create", json!({ "name": "একাদশ" }));
    let class_id = class["id"].as_i64().unwrap();
    let subject = call(
        &mut conn,
        "subjects.create",
        json!({ "class_id": class_id, "name": "উচ্চতর গণিত" }),
    );
    let subject_id = subject["id"].as_i64().unwrap();

    let selected_type = call(
        &mut conn,
        "types.create",
        json!({
            "subject_id": subject_id,
            "name": "সৃজনশীল",
            "kind": "text",
            "description": "পুরোনো নির্দেশনা"
        }),
    );
    let chapter = call(
        &mut conn,
        "chapters.create",
        json!({ "subject_id": subject_id, "name": "অধ্যায় ১" }),
    );

    let doc = json!({
        "format": "question-bank",
        "version": 2,
        "classes": [{
            "name": "একাদশ",
            "description": "",
            "subjects": [{
                "name": "উচ্চতর গণিত",
                "code": "",
                "chapters": [{
                    "name": "অধ্যায় ১",
                    "position": chapter["position"],
                    "description": ""
                }],
                "question_types": [{
                    "name": "সৃজনশীল",
                    "kind": "text",
                    "description": "যেকোনো ৩টি প্রশ্নের উত্তর দাও।"
                }],
                "questions": [{
                    "type": "সৃজনশীল",
                    "chapter": "অধ্যায় ১",
                    "text": "একটি সৃজনশীল প্রশ্ন",
                    "answer": "একটি উত্তর",
                    "instruction": "এই লাইনটি উপেক্ষা করা উচিত"
                }]
            }]
        }],
        "files": []
    });
    let data_base64 =
        base64::engine::general_purpose::STANDARD.encode(serde_json::to_vec(&doc).unwrap());

    let imported = call(
        &mut conn,
        "import",
        json!({
            "data_base64": data_base64,
            "filename": "ai-questions.json",
            "format": "json",
            "mode": "merge"
        }),
    );
    assert_eq!(imported["questions_added"], 1);

    let listed = call(
        &mut conn,
        "questions.list",
        json!({ "subject_id": subject_id }),
    );
    let question = &listed["items"][0];
    assert_eq!(question["type_id"], selected_type["id"]);
    assert_eq!(question["chapter_id"], chapter["id"]);
    assert_eq!(question["type_description"], "যেকোনো ৩টি প্রশ্নের উত্তর দাও।");
}

#[test]
fn backup_preview_and_scoped_date_filter() {
    let mut conn = app();

    let class_a = call(&mut conn, "classes.create", json!({ "name": "দশম" }));
    let class_a_id = class_a["id"].as_i64().unwrap();
    let subject_a = call(
        &mut conn,
        "subjects.create",
        json!({ "class_id": class_a_id, "name": "গণিত" }),
    );
    let subject_a_id = subject_a["id"].as_i64().unwrap();
    let plain_a = call(
        &mut conn,
        "types.list",
        json!({ "subject_id": subject_a_id }),
    )
    .as_array()
    .unwrap()
    .iter()
    .find(|t| t["kind"] == "text")
    .unwrap()
    .clone();
    let q1 = call(
        &mut conn,
        "questions.create",
        json!({ "subject_id": subject_a_id, "type_id": plain_a["id"], "text": "প্রশ্ন এক" }),
    );
    let q1_id = q1["id"].as_i64().unwrap();
    let q2 = call(
        &mut conn,
        "questions.create",
        json!({ "subject_id": subject_a_id, "type_id": plain_a["id"], "text": "প্রশ্ন দুই" }),
    );
    let q2_id = q2["id"].as_i64().unwrap();

    let class_b = call(&mut conn, "classes.create", json!({ "name": "একাদশ" }));
    let class_b_id = class_b["id"].as_i64().unwrap();
    let subject_b = call(
        &mut conn,
        "subjects.create",
        json!({ "class_id": class_b_id, "name": "পদার্থ" }),
    );
    let subject_b_id = subject_b["id"].as_i64().unwrap();
    let plain_b = call(
        &mut conn,
        "types.list",
        json!({ "subject_id": subject_b_id }),
    )
    .as_array()
    .unwrap()
    .iter()
    .find(|t| t["kind"] == "text")
    .unwrap()
    .clone();
    let q3 = call(
        &mut conn,
        "questions.create",
        json!({ "subject_id": subject_b_id, "type_id": plain_b["id"], "text": "প্রশ্ন তিন" }),
    );
    let q3_id = q3["id"].as_i64().unwrap();

    conn.execute(
        "UPDATE questions SET created_at='2024-01-10 09:00:00', updated_at=NULL WHERE id=?",
        [q1_id],
    )
    .unwrap();
    conn.execute(
        "UPDATE questions SET created_at='2024-01-01 09:00:00', updated_at='2024-03-05 09:00:00' WHERE id=?",
        [q2_id],
    )
    .unwrap();
    conn.execute(
        "UPDATE questions SET created_at='2024-02-20 09:00:00', updated_at=NULL WHERE id=?",
        [q3_id],
    )
    .unwrap();

    let all = call(
        &mut conn,
        "backup.preview",
        json!({ "scope": "class", "all_classes": true }),
    );
    assert_eq!(all["questions"], 3);
    assert_eq!(all["classes"], 2);

    // q2 falls in March because updated_at wins over created_at.
    let january = call(
        &mut conn,
        "backup.preview",
        json!({
            "scope": "class",
            "all_classes": true,
            "date_from": "2024-01-01",
            "date_to": "2024-01-31"
        }),
    );
    assert_eq!(january["questions"], 1);

    let feb_onwards = call(
        &mut conn,
        "backup.preview",
        json!({
            "scope": "class",
            "class_ids": [class_a_id],
            "date_from": "2024-02-01",
            "date_to": "2024-12-31"
        }),
    );
    assert_eq!(feb_onwards["questions"], 1);
    assert_eq!(feb_onwards["classes"], 1);

    let exported = call(
        &mut conn,
        "backup.export",
        json!({ "scope": "class", "class_ids": [class_a_id] }),
    );
    let doc: Value =
        serde_json::from_slice(&base64_decode(exported["data_base64"].as_str().unwrap())).unwrap();
    assert_eq!(doc["classes"].as_array().unwrap().len(), 1);
    assert_eq!(doc["backup"]["scope"], "class");
    assert_eq!(
        doc["classes"][0]["subjects"][0]["questions"]
            .as_array()
            .unwrap()
            .len(),
        2
    );

    let empty = call(
        &mut conn,
        "backup.preview",
        json!({
            "scope": "class",
            "class_ids": [class_a_id],
            "date_from": "2025-01-01",
            "date_to": "2025-12-31"
        }),
    );
    assert_eq!(empty["questions"], 0);
}

#[test]
fn questions_sort_newest_and_oldest() {
    let mut conn = app();
    let class = call(&mut conn, "classes.create", json!({ "name": "অষ্টম" }));
    let class_id = class["id"].as_i64().unwrap();
    let subject = call(
        &mut conn,
        "subjects.create",
        json!({ "class_id": class_id, "name": "বিজ্ঞান" }),
    );
    let subject_id = subject["id"].as_i64().unwrap();
    let plain = call(&mut conn, "types.list", json!({ "subject_id": subject_id }))
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["kind"] == "text")
        .unwrap()
        .clone();
    let first = call(
        &mut conn,
        "questions.create",
        json!({ "subject_id": subject_id, "type_id": plain["id"], "text": "প্রথম প্রশ্ন" }),
    );
    let second = call(
        &mut conn,
        "questions.create",
        json!({ "subject_id": subject_id, "type_id": plain["id"], "text": "দ্বিতীয় প্রশ্ন" }),
    );
    let first_id = first["id"].as_i64().unwrap();
    let second_id = second["id"].as_i64().unwrap();

    let newest = call(
        &mut conn,
        "questions.list",
        json!({ "subject_id": subject_id, "sort": "newest" }),
    );
    assert_eq!(newest["items"][0]["id"], second_id);
    let oldest = call(
        &mut conn,
        "questions.list",
        json!({ "subject_id": subject_id, "sort": "oldest" }),
    );
    assert_eq!(oldest["items"][0]["id"], first_id);
    let default = call(
        &mut conn,
        "questions.list",
        json!({ "subject_id": subject_id }),
    );
    assert_eq!(default["items"][0]["id"], second_id);
}

#[test]
fn filters_and_random_generation() {
    let mut conn = app();
    let class = call(&mut conn, "classes.create", json!({ "name": "নবম" }));
    let class_id = class["id"].as_i64().unwrap();
    let subject = call(
        &mut conn,
        "subjects.create",
        json!({ "class_id": class_id, "name": "পদার্থবিজ্ঞান" }),
    );
    let subject_id = subject["id"].as_i64().unwrap();
    let types = call(&mut conn, "types.list", json!({ "subject_id": subject_id }));
    let plain = types
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["kind"] == "text")
        .unwrap()
        .clone();

    for i in 0..5 {
        call(
            &mut conn,
            "questions.create",
            json!({
                "subject_id": subject_id,
                "type_id": plain["id"],
                "text": format!("প্রশ্ন {i}"),
                "answer": "উত্তর",
                "difficulty": if i % 2 == 0 { "easy" } else { "hard" }
            }),
        );
    }

    let easy = call(
        &mut conn,
        "questions.list",
        json!({ "subject_id": subject_id, "difficulty": "easy" }),
    );
    assert_eq!(easy["total"], 3);

    let paper = call(
        &mut conn,
        "generate",
        json!({
            "subject_id": subject_id,
            "random": { "difficulty": "easy", "count": 2 },
            "shuffle_questions": true,
            "include_answers": true
        }),
    );
    assert_eq!(paper["total_questions"], 2);
    assert_eq!(paper["institute"]["name"], "");

    let hidden = call(
        &mut conn,
        "generate",
        json!({
            "subject_id": subject_id,
            "random": { "difficulty": "easy", "count": 1 },
            "include_answers": false
        }),
    );
    assert_eq!(hidden["include_answers"], false);
    assert!(hidden["questions"][0]["answer"].is_string());

    let err = service::call(
        &mut conn,
        "generate",
        json!({
            "subject_id": subject_id,
            "random": { "difficulty": "hard", "count": 99 }
        }),
    )
    .unwrap_err();
    assert_eq!(err.status, 422);
    assert!(err.message.contains("Only 2"));
}

#[test]
fn export_import_roundtrip_json_and_sqlite() {
    let mut conn = app();
    let class = call(&mut conn, "classes.create", json!({ "name": "একাদশ" }));
    let class_id = class["id"].as_i64().unwrap();
    let subject = call(
        &mut conn,
        "subjects.create",
        json!({ "class_id": class_id, "name": "রসায়ন" }),
    );
    let subject_id = subject["id"].as_i64().unwrap();
    let types = call(&mut conn, "types.list", json!({ "subject_id": subject_id }));
    let mcq = types
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["kind"] == "mcq")
        .unwrap()
        .clone();
    call(
        &mut conn,
        "questions.create",
        json!({
            "subject_id": subject_id,
            "type_id": mcq["id"],
            "text": "পানির সংকেত কী?",
            "options": ["H2O", "CO2", "O2", "NaCl"],
            "correct_option": 1,
            "lang": "bn"
        }),
    );

    let exported = call(&mut conn, "export", json!({ "format": "json" }));
    let json_bytes = base64_decode(exported["data_base64"].as_str().unwrap());
    assert!(String::from_utf8_lossy(&json_bytes).contains("question-bank"));

    call(&mut conn, "classes.delete", json!({ "id": class_id }));
    assert_eq!(
        call(&mut conn, "classes.list", json!({}))
            .as_array()
            .unwrap()
            .len(),
        0
    );

    let imported = call(
        &mut conn,
        "import",
        json!({
            "data_base64": exported["data_base64"],
            "filename": "questions.json",
            "mode": "merge"
        }),
    );
    assert_eq!(imported["classes_created"], 1);
    assert_eq!(imported["questions_added"], 1);

    let classes = call(&mut conn, "classes.list", json!({}));
    assert_eq!(classes.as_array().unwrap().len(), 1);

    let sqlite = call(&mut conn, "export", json!({ "format": "sqlite" }));
    let bytes = base64_decode(sqlite["data_base64"].as_str().unwrap());
    assert!(bytes.starts_with(b"SQLite format 3"));

    let mut restored = db::open_in_memory().unwrap();
    db::deserialize(&mut restored, &bytes).unwrap();
    db::run_migrations(&restored).unwrap();
    let classes = questionbank_core::basic::list_classes(&restored).unwrap();
    assert_eq!(classes.len(), 1);

    // Import the SQLite snapshot into a fresh database too.
    let mut fresh = db::open_in_memory().unwrap();
    db::run_migrations(&fresh).unwrap();
    let imported = call(
        &mut fresh,
        "import",
        json!({
            "data_base64": sqlite["data_base64"],
            "filename": "backup.sqlite",
            "mode": "merge"
        }),
    );
    assert_eq!(imported["questions_added"], 1);
}

#[test]
fn validation_and_conflicts() {
    let mut conn = app();
    call(&mut conn, "classes.create", json!({ "name": "দ্বাদশ" }));

    let err = service::call(&mut conn, "classes.create", json!({ "name": "দ্বাদশ" })).unwrap_err();
    assert_eq!(err.status, 409);

    let err = service::call(&mut conn, "classes.create", json!({ "name": "  " })).unwrap_err();
    assert_eq!(err.status, 400);
    assert_eq!(err.message, "name is required");

    let err = service::call(&mut conn, "nope", json!({})).unwrap_err();
    assert_eq!(err.status, 404);
}

#[test]
fn legacy_paper_file_urls_are_resolved() {
    let mut conn = app();
    conn.execute(
        "INSERT INTO files (filename, mime, size, data) VALUES ('x.png','image/png',3,X'000102')",
        [],
    )
    .unwrap();
    let file_id = conn.last_insert_rowid();
    let data = format!(
        r#"{{"title":"পুরোনো","institute":{{"logo_url":"/api/files/{file_id}"}},"questions":[{{"image_url":"/api/files/{file_id}"}}]}}"#
    )
    .replace('\'', "''");
    conn.execute(
        &format!("INSERT INTO papers (title, data) VALUES ('পুরোনো', '{data}')"),
        [],
    )
    .unwrap();
    let paper_id = conn.last_insert_rowid();

    let paper = call(&mut conn, "papers.get", json!({ "id": paper_id }));
    let logo = paper["institute"]["logo_url"].as_str().unwrap();
    assert!(logo.starts_with("data:image/png;base64,"));
    assert_eq!(paper["questions"][0]["image_url"], logo);
    assert_eq!(paper["include_answers"], false);
}

#[test]
fn full_and_class_backups_restore() {
    let mut conn = app();
    call(
        &mut conn,
        "institute.update",
        json!({ "name": "আদর্শ বিদ্যালয়", "location": "ঢাকা" }),
    );

    let class_a = call(
        &mut conn,
        "classes.create",
        json!({ "name": "দশম শ্রেণি", "description": "SSC" }),
    );
    let class_a_id = class_a["id"].as_i64().unwrap();
    let subject_a = call(
        &mut conn,
        "subjects.create",
        json!({ "class_id": class_a_id, "name": "গণিত", "code": "MATH" }),
    );
    let subject_a_id = subject_a["id"].as_i64().unwrap();
    let mcq = call(
        &mut conn,
        "types.list",
        json!({ "subject_id": subject_a_id }),
    )
    .as_array()
    .unwrap()
    .iter()
    .find(|t| t["kind"] == "mcq")
    .unwrap()
    .clone();
    call(
        &mut conn,
        "questions.create",
        json!({
            "subject_id": subject_a_id,
            "type_id": mcq["id"],
            "text": "২ + ২ কত?",
            "options": ["২", "৩", "৪", "৫"],
            "correct_option": 3,
            "lang": "bn"
        }),
    );
    let paper = call(
        &mut conn,
        "generate",
        json!({
            "title": "মডেল টেস্ট",
            "subject_id": subject_a_id,
            "question_ids": [1],
            "include_answers": true,
            "save": true
        }),
    );
    let paper_id = paper["id"].as_i64().unwrap();

    let class_b = call(&mut conn, "classes.create", json!({ "name": "একাদশ শ্রেণি" }));
    let class_b_id = class_b["id"].as_i64().unwrap();
    let subject_b = call(
        &mut conn,
        "subjects.create",
        json!({ "class_id": class_b_id, "name": "রসায়ন" }),
    );
    let subject_b_id = subject_b["id"].as_i64().unwrap();
    let plain = call(
        &mut conn,
        "types.list",
        json!({ "subject_id": subject_b_id }),
    )
    .as_array()
    .unwrap()
    .iter()
    .find(|t| t["kind"] == "text")
    .unwrap()
    .clone();
    call(
        &mut conn,
        "questions.create",
        json!({
            "subject_id": subject_b_id,
            "type_id": plain["id"],
            "text": "পানির সংকেত লেখো।",
            "answer": "H₂O"
        }),
    );

    let full = call(&mut conn, "backup.export", json!({ "scope": "full" }));
    assert!(full["filename"].as_str().unwrap().ends_with(".sqlite"));
    let full_bytes = base64_decode(full["data_base64"].as_str().unwrap());
    assert!(full_bytes.starts_with(b"SQLite format 3"));

    call(&mut conn, "classes.delete", json!({ "id": class_a_id }));
    call(&mut conn, "classes.delete", json!({ "id": class_b_id }));
    call(&mut conn, "papers.delete", json!({ "id": paper_id }));
    assert_eq!(
        call(&mut conn, "classes.list", json!({}))
            .as_array()
            .unwrap()
            .len(),
        0
    );

    let restored = call(
        &mut conn,
        "backup.restore",
        json!({ "data_base64": full["data_base64"], "filename": "full.sqlite" }),
    );
    assert_eq!(restored["scope"], "full");
    assert_eq!(restored["mode"], "replace");
    assert_eq!(restored["classes"], 2);
    assert_eq!(restored["subjects"], 2);
    assert_eq!(restored["questions"], 2);
    assert_eq!(restored["papers"], 1);
    assert_eq!(
        call(&mut conn, "papers.get", json!({ "id": paper_id }))["title"],
        "মডেল টেস্ট"
    );

    let class_backup = call(
        &mut conn,
        "backup.export",
        json!({ "scope": "class", "class_id": class_a_id }),
    );
    assert!(class_backup["filename"]
        .as_str()
        .unwrap()
        .ends_with(".json"));
    let doc: Value = serde_json::from_slice(&base64_decode(
        class_backup["data_base64"].as_str().unwrap(),
    ))
    .unwrap();
    assert_eq!(doc["backup"]["scope"], "class");
    assert_eq!(doc["backup"]["class_name"], "দশম শ্রেণি");
    assert_eq!(doc["institute"]["name"], "");
    assert_eq!(doc["classes"].as_array().unwrap().len(), 1);
    assert_eq!(
        doc["classes"][0]["subjects"][0]["questions"]
            .as_array()
            .unwrap()
            .len(),
        1
    );

    call(&mut conn, "classes.delete", json!({ "id": class_a_id }));
    call(
        &mut conn,
        "institute.update",
        json!({ "name": "স্থানীয় বিদ্যালয়" }),
    );
    assert_eq!(
        call(&mut conn, "classes.list", json!({}))
            .as_array()
            .unwrap()
            .len(),
        1
    );

    let restored = call(
        &mut conn,
        "backup.restore",
        json!({
            "data_base64": class_backup["data_base64"],
            "filename": class_backup["filename"]
        }),
    );
    assert_eq!(restored["scope"], "class");
    assert_eq!(restored["mode"], "merge");
    assert_eq!(restored["classes_created"], 1);
    assert_eq!(restored["questions_added"], 1);
    assert_eq!(restored["classes"], 2);
    assert_eq!(
        call(&mut conn, "institute.get", json!({}))["name"],
        "স্থানীয় বিদ্যালয়"
    );
    assert_eq!(
        call(&mut conn, "classes.list", json!({}))
            .as_array()
            .unwrap()
            .len(),
        2
    );
}

#[test]
fn full_backup_restore_persists_on_a_file_database() {
    let dir = std::env::temp_dir().join(format!("questionbank-restore-{}", std::process::id()));
    let _ = std::fs::remove_dir_all(&dir);
    std::fs::create_dir_all(&dir).unwrap();
    let path = dir.join("app.sqlite");
    let path = path.to_string_lossy().to_string();

    {
        let mut conn = db::open(&path).unwrap();
        db::run_migrations(&conn).unwrap();
        let class = call(&mut conn, "classes.create", json!({ "name": "ফাইল শ্রেণি" }));
        let class_id = class["id"].as_i64().unwrap();
        let subject = call(
            &mut conn,
            "subjects.create",
            json!({ "class_id": class_id, "name": "জীববিজ্ঞান" }),
        );
        let subject_id = subject["id"].as_i64().unwrap();
        let plain = call(&mut conn, "types.list", json!({ "subject_id": subject_id }))
            .as_array()
            .unwrap()
            .iter()
            .find(|t| t["kind"] == "text")
            .unwrap()
            .clone();
        call(
            &mut conn,
            "questions.create",
            json!({
                "subject_id": subject_id,
                "type_id": plain["id"],
                "text": "কোষ কী?"
            }),
        );

        let full = call(&mut conn, "backup.export", json!({ "scope": "full" }));
        call(&mut conn, "classes.delete", json!({ "id": class_id }));
        assert_eq!(
            call(&mut conn, "classes.list", json!({}))
                .as_array()
                .unwrap()
                .len(),
            0
        );

        let restored = call(
            &mut conn,
            "backup.restore",
            json!({ "data_base64": full["data_base64"], "filename": full["filename"] }),
        );
        assert_eq!(restored["classes"], 1);
        assert_eq!(restored["questions"], 1);
    }

    let conn = db::open(&path).unwrap();
    let classes = questionbank_core::basic::list_classes(&conn).unwrap();
    assert_eq!(classes.len(), 1);
    assert_eq!(classes[0].name, "ফাইল শ্রেণি");
    let questions = questionbank_core::questions::query_questions(
        &conn,
        false,
        " WHERE q.subject_id = 1",
        vec![],
    )
    .unwrap();
    assert_eq!(questions.len(), 1);
    drop(conn);
    let _ = std::fs::remove_dir_all(&dir);
}

#[test]
fn layout_presets_are_saved_and_restored_by_full_backup() {
    let mut conn = app();

    let saved = call(
        &mut conn,
        "presets.save",
        json!({
            "name": "পরীক্ষা",
            "layout": { "pageSize": "A3", "watermark": { "size": 30 } }
        }),
    );
    let id = saved["id"].as_i64().unwrap();
    assert_eq!(saved["name"], "পরীক্ষা");
    assert_eq!(saved["layout"]["pageSize"], "A3");
    assert_eq!(saved["layout"]["watermark"]["size"], 30);

    let updated = call(
        &mut conn,
        "presets.save",
        json!({ "name": "পরীক্ষা", "layout": { "pageSize": "A5" } }),
    );
    assert_eq!(updated["id"], id);
    assert_eq!(updated["layout"]["pageSize"], "A5");
    assert_eq!(
        call(&mut conn, "presets.list", json!({}))
            .as_array()
            .unwrap()
            .len(),
        1
    );

    let full = call(&mut conn, "backup.export", json!({ "scope": "full" }));

    call(
        &mut conn,
        "presets.save",
        json!({ "name": "অন্য", "layout": { "columns": 2 } }),
    );
    assert_eq!(
        call(&mut conn, "presets.list", json!({}))
            .as_array()
            .unwrap()
            .len(),
        2
    );

    let restored = call(
        &mut conn,
        "backup.restore",
        json!({ "data_base64": full["data_base64"], "filename": full["filename"] }),
    );
    assert_eq!(restored["scope"], "full");

    let list = call(&mut conn, "presets.list", json!({}));
    let items = list.as_array().unwrap();
    assert_eq!(items.len(), 1);
    assert_eq!(items[0]["id"], id);
    assert_eq!(items[0]["name"], "পরীক্ষা");
    assert_eq!(items[0]["layout"]["pageSize"], "A5");

    call(&mut conn, "presets.delete", json!({ "id": id }));
    assert_eq!(
        call(&mut conn, "presets.list", json!({}))
            .as_array()
            .unwrap()
            .len(),
        0
    );
}

#[test]
fn per_field_alignment_is_stored_and_preserved() {
    let mut conn = app();
    let class = call(&mut conn, "classes.create", json!({ "name": "নবম শ্রেণি" }));
    let class_id = class["id"].as_i64().unwrap();
    let subject = call(
        &mut conn,
        "subjects.create",
        json!({ "class_id": class_id, "name": "বাংলা" }),
    );
    let subject_id = subject["id"].as_i64().unwrap();
    let plain = call(&mut conn, "types.list", json!({ "subject_id": subject_id }))
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["kind"] == "text")
        .unwrap()
        .clone();

    let question = call(
        &mut conn,
        "questions.create",
        json!({
            "subject_id": subject_id,
            "type_id": plain["id"],
            "text": "প্রশ্ন",
            "answer": "উত্তর",
            "description": "সমাধান",
            "align": "center",
            "answer_align": "right",
            "description_align": "justify"
        }),
    );
    let id = question["id"].as_i64().unwrap();
    assert_eq!(question["align"], "center");
    assert_eq!(question["answer_align"], "right");
    assert_eq!(question["description_align"], "justify");

    let updated = call(
        &mut conn,
        "questions.update",
        json!({ "id": id, "text": "পরিবর্তিত প্রশ্ন" }),
    );
    assert_eq!(updated["align"], "center");
    assert_eq!(updated["answer_align"], "right");
    assert_eq!(updated["description_align"], "justify");

    let err = service::call(
        &mut conn,
        "questions.create",
        json!({
            "subject_id": subject_id,
            "type_id": plain["id"],
            "text": "ভুল সারিবদ্ধতা",
            "align": "diagonal"
        }),
    )
    .unwrap_err();
    assert_eq!(err.status, 400);
}

#[test]
fn answer_image_can_be_added_kept_exported_and_removed() {
    let mut conn = app();
    let class = call(&mut conn, "classes.create", json!({ "name": "অষ্টম শ্রেণি" }));
    let class_id = class["id"].as_i64().unwrap();
    let subject = call(
        &mut conn,
        "subjects.create",
        json!({ "class_id": class_id, "name": "বিজ্ঞান" }),
    );
    let subject_id = subject["id"].as_i64().unwrap();
    let plain = call(&mut conn, "types.list", json!({ "subject_id": subject_id }))
        .as_array()
        .unwrap()
        .iter()
        .find(|t| t["kind"] == "text")
        .unwrap()
        .clone();

    // 1x1 transparent PNG.
    let png = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=";
    let question = call(
        &mut conn,
        "questions.create",
        json!({
            "subject_id": subject_id,
            "type_id": plain["id"],
            "text": "চিত্রটি কী?",
            "answer": "একটি বিন্দু",
            "answer_image": { "data_base64": png }
        }),
    );
    let id = question["id"].as_i64().unwrap();
    let url = question["answer_image_url"].as_str().unwrap();
    assert!(url.starts_with("data:image/png;base64,"));

    // Updating other fields keeps the answer image.
    let updated = call(
        &mut conn,
        "questions.update",
        json!({ "id": id, "text": "পরিবর্তিত প্রশ্ন" }),
    );
    assert_eq!(updated["answer_image_url"], url);

    // JSON export carries the answer image under its own file key.
    let exported = call(
        &mut conn,
        "export",
        json!({ "format": "json", "include_files": true }),
    );
    let doc: Value =
        serde_json::from_slice(&base64_decode(exported["data_base64"].as_str().unwrap())).unwrap();
    let exported_question = &doc["classes"][0]["subjects"][0]["questions"][0];
    assert!(exported_question["answer_image"].as_str().is_some());
    assert!(exported_question["image"].is_null());

    let mut fresh = app();
    let stats = call(
        &mut fresh,
        "import",
        json!({
            "data_base64": exported["data_base64"],
            "filename": "export.json",
            "mode": "merge"
        }),
    );
    assert_eq!(stats["questions_added"], 1);
    let imported = call(
        &mut fresh,
        "questions.list",
        json!({ "subject_id": 1, "limit": 10 }),
    );
    assert!(imported["items"][0]["answer_image_url"]
        .as_str()
        .unwrap()
        .starts_with("data:image/png;base64,"));

    // Removing it also purges the now-unused file row.
    let removed = call(
        &mut conn,
        "questions.update",
        json!({ "id": id, "remove_answer_image": true }),
    );
    assert!(removed["answer_image_url"].is_null());
    let files: i64 = conn
        .query_row("SELECT COUNT(*) FROM files", [], |r| r.get(0))
        .unwrap();
    assert_eq!(files, 0);
}

fn base64_decode(text: &str) -> Vec<u8> {
    use base64::Engine;
    base64::engine::general_purpose::STANDARD
        .decode(text)
        .expect("valid base64")
}
