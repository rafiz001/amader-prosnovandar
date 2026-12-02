-- Optional figure attached to a question's answer/solution. It is rendered with
-- the answer when answers are included in a paper, and is independent of the
-- question's own figure (image_id).

ALTER TABLE questions ADD COLUMN answer_image_id INTEGER REFERENCES files(id) ON DELETE SET NULL;
CREATE INDEX idx_questions_answer_image ON questions(answer_image_id);
