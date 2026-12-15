-- Çıkışta kullanılmamış izin ücreti ve diğer ücret alacakları için sistem kalemleri.
INSERT INTO hr_pay_components
  (company_id, country_code, component_code, component_name, kind, calc_type, sgk_taxable, income_tax_taxable, stamp_taxable,
   exemption_type, recurrence, system_code, gl_map_key, description)
SELECT NULL, 'TR', v.code, v.name, 'Kazanc', 'Tutar', TRUE, TRUE, TRUE, 'Yok', 'TekSeferlik', v.sys, 'GIDER_UCRET', v.descr
FROM (VALUES
  ('IZIN_UCRETI', 'Kullanılmamış yıllık izin ücreti', 'IZIN_UCRETI', 'Çıkışta ödenen kullanılmamış izin ücreti (md.59); SGK + GV + damga vergisine tabi'),
  ('DIGER_ALACAK', 'Ödenmemiş diğer ücret alacakları', 'DIGER_ALACAK', 'Çıkışta ödenen ücret niteliğindeki diğer alacaklar')
) AS v(code, name, sys, descr)
WHERE NOT EXISTS (SELECT 1 FROM hr_pay_components c WHERE c.company_id IS NULL AND c.country_code='TR' AND c.component_code=v.code);
