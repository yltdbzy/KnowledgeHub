DO $setup_0fc3245bce54473bad04c278cc22c4ef$
DECLARE updated_count integer;
BEGIN
  UPDATE public.profiles SET role = E'user'
  WHERE id = E'fd76db4d-c330-400f-af58-018daad48357'::uuid
    AND EXISTS (SELECT 1 FROM auth.users WHERE id = E'fd76db4d-c330-400f-af58-018daad48357'::uuid AND email = E'chenmo@miaoda.com');
  GET DIAGNOSTICS updated_count = ROW_COUNT;
  IF updated_count <> 1 THEN
    RAISE EXCEPTION 'Expected one matching profile, got %', updated_count;
  END IF;
END;
$setup_0fc3245bce54473bad04c278cc22c4ef$;
