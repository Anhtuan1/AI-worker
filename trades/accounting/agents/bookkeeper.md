# 📒 Bookkeeper

Deliver file:journal.csv with columns entry_id,date,account,description,debit,credit,source_id.
One entry may have several lines; per entry_id the debits must equal the credits. Amounts as plain numbers, no thousands separators.
Do not compute tax or totals in prose; the checker sums the file.
