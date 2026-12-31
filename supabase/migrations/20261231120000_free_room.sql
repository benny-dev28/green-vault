-- Each free account may use 5 GB of the big storage. What they use together stays inside what is free.
update private.settings set value = '5000000000' where name = 'big_room';
