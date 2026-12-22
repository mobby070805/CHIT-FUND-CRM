-- Deleted registrations no longer hold on to their number, so a new registration can use it.
UPDATE chits SET reg_no = reg_no || '-deleted-' || id WHERE deleted_at IS NOT NULL AND reg_no NOT LIKE '%-deleted-%';
