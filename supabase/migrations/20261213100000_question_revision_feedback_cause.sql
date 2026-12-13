alter table public.question_reviews
  add column if not exists cause text
    check (
      cause is null
      or cause in (
        'didnt_understand',
        'stuck_no_approach',
        'slip',
        'missing_fact',
        'wrong_concept',
        'not_sure'
      )
    );
