-- Hand-written migration: Drizzle cannot express exclusion constraints.
--
-- Rule: one provider's availability slots may never overlap in time.
--
-- A UNIQUE constraint can only say "no two rows have EQUAL values". An
-- EXCLUSION constraint generalises that to any operator: here, no two rows may
-- have an equal provider_id (=) AND overlapping time ranges (&&).
--
-- '[)' makes each range include its start and exclude its end, so a slot
-- ending at 11:00 and another starting at 11:00 do not count as overlapping.
--
-- btree_gist lets the GiST index that backs the constraint handle the plain
-- equality comparison on a uuid column.
CREATE EXTENSION IF NOT EXISTS btree_gist;
--> statement-breakpoint
ALTER TABLE "availability_slots"
  ADD CONSTRAINT "availability_slots_no_overlap"
  EXCLUDE USING gist (
    "provider_id" WITH =,
    tstzrange("start_time", "end_time", '[)') WITH &&
  );
