-- Add editable, shared PWA splash slogans to the existing appearance row.
-- Existing website_appearance row-level security remains in force.
ALTER TABLE public.website_appearance
  ADD COLUMN IF NOT EXISTS splash_slogans text[] NOT NULL DEFAULT ARRAY[
    'Good Whiskey. Good People.',
    'Good pours. Better company.',
    'A little oak. A lot of character.',
    'Find your next favorite.',
    'Barrel picks and good people.',
    'Here’s to what’s in the glass.'
  ]::text[];

UPDATE public.website_appearance
SET splash_slogans = ARRAY[
  'Good Whiskey. Good People.',
  'Good pours. Better company.',
  'A little oak. A lot of character.',
  'Find your next favorite.',
  'Barrel picks and good people.',
  'Here’s to what’s in the glass.'
]::text[]
WHERE id = 1
  AND (splash_slogans IS NULL OR cardinality(splash_slogans) = 0);
