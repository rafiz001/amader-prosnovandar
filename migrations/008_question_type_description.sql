-- Optional short instruction shown as the section description when a paper is
-- grouped by question type.
ALTER TABLE question_types ADD COLUMN description TEXT NOT NULL DEFAULT '';
