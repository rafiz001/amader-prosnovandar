-- Per-field text alignment. The existing `align` column is the question-text
-- alignment; `answer_align` and `description_align` are empty (inherit the
-- question alignment) or one of left/right/center/justify.

ALTER TABLE questions ADD COLUMN answer_align TEXT NOT NULL DEFAULT '';
ALTER TABLE questions ADD COLUMN description_align TEXT NOT NULL DEFAULT '';
