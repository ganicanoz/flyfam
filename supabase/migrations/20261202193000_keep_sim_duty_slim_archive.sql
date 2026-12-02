-- archive_and_cleanup inserts a slim card, then DELETE fires tg_flights_ops_log_bd.
-- flight_row_was_live_tracked() is false for sim/duty_off, so the trigger deleted
-- the card it had just written. Past simulator days therefore vanished and the
-- calendar had nothing to paint blue.
-- User clear still strips the card afterwards via remove_me_from_flight.

create or replace function public.tg_flights_ops_log_bd()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_crew_ids uuid[];
  v_existing_reason text;
  v_tracked boolean;
begin
  if coalesce(old.roster_entry_kind, 'flight') not in ('flight', 'duty_off', 'sim') then
    return old;
  end if;

  if coalesce(old.roster_entry_kind, 'flight') = 'flight' then
    perform public.flight_ops_log_insert_from_flight('deleted', old, 'removed from live flights');
  end if;

  v_tracked := public.flight_row_was_live_tracked(old);

  if not v_tracked then
    -- sim / duty_off: keep a slim card already written by archive_and_cleanup.
    -- Do not insert one here (explicit delete of a not-yet-archived duty stays gone).
    if coalesce(old.roster_entry_kind, 'flight') in ('duty_off', 'sim') then
      return old;
    end if;
    delete from public.flights_archive a where a.original_flight_id = old.id;
    return old;
  end if;

  select coalesce(array_agg(distinct fc.crew_id), '{}'::uuid[])
    into v_crew_ids
  from public.flight_crew fc
  where fc.flight_id = old.id;

  if cardinality(v_crew_ids) = 0 and old.crew_id is not null then
    v_crew_ids := array[old.crew_id];
  end if;

  select a.archived_reason
    into v_existing_reason
  from public.flights_archive a
  where a.original_flight_id = old.id;

  if v_existing_reason is not null then
    update public.flights_archive a
    set
      crew_id = coalesce(a.crew_id, old.crew_id, v_crew_ids[1]),
      crew_ids = case
        when coalesce(cardinality(a.crew_ids), 0) = 0 then coalesce(v_crew_ids, '{}'::uuid[])
        else a.crew_ids
      end,
      flight_snapshot = coalesce(a.flight_snapshot, public.flight_card_snapshot(old))
    where a.original_flight_id = old.id;
    return old;
  end if;

  insert into public.flights_archive (
    original_flight_id,
    crew_id,
    crew_ids,
    flight_number,
    flight_date,
    scheduled_departure,
    scheduled_arrival,
    flight_status,
    api_refresh_phase,
    archived_reason,
    flight_snapshot
  ) values (
    old.id,
    coalesce(old.crew_id, v_crew_ids[1]),
    v_crew_ids,
    old.flight_number,
    old.flight_date,
    old.scheduled_departure,
    old.scheduled_arrival,
    old.flight_status,
    'passive_past',
    'past_12h_slim_card',
    public.flight_card_snapshot(old)
  );
  return old;
end;
$$;
