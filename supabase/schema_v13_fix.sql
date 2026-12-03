-- Fix for "UPDATE requires a WHERE clause" when pressing "Make a new code".
-- Only needed if you already ran schema_v13.sql before this fix. Safe to run more than once.
create or replace function rotate_qr_token() returns text language plpgsql security definer set search_path = public as $$
declare t text := replace(gen_random_uuid()::text, '-', '');
begin
  if not can_manage_attendance() then raise exception 'Not allowed'; end if;
  update attendance_security set qr_token = t where id;
  return t;
end $$;
grant execute on function rotate_qr_token() to authenticated;
