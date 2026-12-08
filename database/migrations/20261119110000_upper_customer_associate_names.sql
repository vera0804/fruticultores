-- Los nombres de clientes y asociados quedan en mayúsculas.
-- También los nombres ya copiados en selección, alistado, ventas y guías.
-- Solo fruticultores_llano_bonito.

DO $$
BEGIN
  IF current_database() <> 'fruticultores_llano_bonito' THEN
    RAISE EXCEPTION
      'Esta migración solo puede aplicarse en fruticultores_llano_bonito. Base actual: %',
      current_database();
  END IF;

  UPDATE public.customers
  SET name = upper(btrim(name))
  WHERE name IS DISTINCT FROM upper(btrim(name));

  UPDATE public.customers
  SET contact_name = upper(btrim(name))
  WHERE contact_same_as_customer = true
    AND contact_name IS DISTINCT FROM upper(btrim(name));

  UPDATE public.associates
  SET full_name = upper(btrim(full_name))
  WHERE full_name IS NOT NULL
    AND full_name IS DISTINCT FROM upper(btrim(full_name));

  UPDATE public.associates
  SET legal_name = upper(btrim(legal_name))
  WHERE legal_name IS NOT NULL
    AND legal_name IS DISTINCT FROM upper(btrim(legal_name));

  UPDATE public.fruit_selection_receipts
  SET associate_name = upper(btrim(associate_name))
  WHERE associate_name IS DISTINCT FROM upper(btrim(associate_name));

  UPDATE public.fruit_pick_lists
  SET customer_name = upper(btrim(customer_name))
  WHERE customer_name IS DISTINCT FROM upper(btrim(customer_name));

  UPDATE public.fruit_pick_list_lines
  SET associate_name = upper(btrim(associate_name))
  WHERE associate_name IS DISTINCT FROM upper(btrim(associate_name));

  UPDATE public.fruit_sales
  SET customer_name = upper(btrim(customer_name))
  WHERE customer_name IS DISTINCT FROM upper(btrim(customer_name));

  UPDATE public.transport_guide_lines
  SET customer_name = upper(btrim(customer_name))
  WHERE customer_name IS DISTINCT FROM upper(btrim(customer_name));
END $$;
