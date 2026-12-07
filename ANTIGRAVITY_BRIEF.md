# Task brief for Antigravity

Build on this working skeleton. Read README.md first, then run the app.

## Product
Study app for massage therapy students in New Brunswick (CMTNB). A student creates a main study session (e.g. "Massage Therapy Course"), adds named sessions of type Skeleton, Muscles (Muscles 1 = upper body, Muscles 2 = lower body from the pelvis), Joints, Nerves, Massage Techniques, Issues (Conditions) or Treatments/Special Tests, Exercises, then picks items. Clicking an item opens a card with details and an image. Add, delete and rename must be easy everywhere.

## Priority 1: content (data/content.json)
Seed data is deliberately small. Expand every category, keeping the same item shape (`id`, `name`, `spot`, `src`, `fields`):
- Upper body muscles: all 16 groups in `data/sources/Muscles.png`, plus head, neck and trunk muscles in `ap_muscles_1.docx`.
- Lower body muscles from the pelvis down (hip, thigh, leg, foot).
- Joints: all 34 listed in `joint_mobilisation.docx`, with the worksheet fields.
- Special tests: every cervical, shoulder, elbow and wrist/hand test in `clinic_speech.docx` (keep the Magee page numbers, red flags, positive signs).
- Bones with landmarks, nerves (plexuses and branches), conditions, techniques, exercises.
- Every item needs a `src` naming the textbook and page. Textbooks: Magee/Manske, Andrade, Tortora/Derrickson, Biel (Trail Guide + workbook), Werner, Porth. Facts written from general knowledge are marked "confirm in textbook": verify them.

## Priority 2: images
Do not copy textbook images (copyright). Use: (a) the built-in SVG diagram with a better `spot` per item, then region-specific SVG art; (b) student uploads (already built); (c) optionally public-domain or CC images (Gray's Anatomy 1918 on Wikimedia Commons, OpenStax A&P) with `credit` filled in.

## Priority 3: study features
Search and filter in the picker, flashcard/quiz mode per session, progress tracking, reorder and rename sessions, printable session summary, bilingual (EN/FR) labels since New Brunswick is bilingual.

## NB context
CMTNB regulates the profession and runs the registration exam. Check cmtnb.ca for the current exam blueprint and competencies and tag items against it. Do not invent exam details.

## Quality bar
Responsive, keyboard accessible, visible focus, reduced-motion respected. Keep dependencies minimal. Add basic API tests.
