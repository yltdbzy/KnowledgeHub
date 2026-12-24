DO $setup_2f123cd700444f4f81ab2dba79c560e6$
DECLARE updated_count integer;
BEGIN
  UPDATE public.profiles SET role = E'admin'
  WHERE id = E'3f6fd96a-2f27-4037-85ac-8d613fb4a844'::uuid
    AND EXISTS (SELECT 1 FROM auth.users WHERE id = E'3f6fd96a-2f27-4037-85ac-8d613fb4a844'::uuid AND email = E'admin@miaoda.com');
  GET DIAGNOSTICS updated_count = ROW_COUNT;
  IF updated_count <> 1 THEN
    RAISE EXCEPTION 'Expected one matching profile, got %', updated_count;
  END IF;
END;
$setup_2f123cd700444f4f81ab2dba79c560e6$;
