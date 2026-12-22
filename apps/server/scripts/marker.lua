-- One atomic evaluation. No token adoption for an unidentified populated store.
local current = redis.call('GET', KEYS[1])
if current then
  if current == ARGV[1] then return 1 end
  return 0
end
if redis.call('DBSIZE') ~= 0 then return 0 end
if redis.call('SET', KEYS[1], ARGV[1], 'NX') then return 1 end
return 0
