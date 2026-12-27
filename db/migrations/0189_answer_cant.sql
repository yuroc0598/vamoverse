ALTER TABLE move_answers DROP CONSTRAINT move_answers_answer_check;
ALTER TABLE move_answers ADD CONSTRAINT move_answers_answer_check CHECK (answer IN ('pending', 'yes', 'no', 'told', 'seen', 'cant'));
