"""
Writes sample-vehicle-positions.pb. The standard GTFS-Realtime fields are written with Google's official bindings
(pip install gtfs-realtime-bindings), so the survey's field numbers for them are checked against the real thing.

The TfNSW extensions (field 1007 on VehiclePosition, VehicleDescriptor and Position) are NOT in the official bindings. Their outer
number (1007) is from TfNSW's documentation; the INNER numbers below are invented for this fixture, because the real ones are
unknown until check-vehicles has run. The survey reports inner numbers as found, so the tests do not depend on them being right.
"""
from google.transit import gtfs_realtime_pb2 as g

T0 = 1796601600

def varint(n):
    out = bytearray()
    while True:
        b = n & 0x7F
        n >>= 7
        out.append(b | (0x80 if n else 0))
        if not n:
            return bytes(out)

def field_varint(num, value):
    return varint(num << 3) + varint(value)

def field_bytes(num, payload):
    return varint((num << 3) | 2) + varint(len(payload)) + payload

def vehicle_entity(entity_id, trip_id, vehicle_id, label, lat, lon, bearing, ts, occupancy, track_dir, tfnsw_desc, cars):
    vp = g.VehiclePosition()
    if trip_id:
        vp.trip.trip_id = trip_id
    if ts:
        vp.timestamp = ts
    if occupancy is not None:
        vp.occupancy_status = occupancy
    vp.stop_id = "2000000"
    vp_bytes = vp.SerializeToString()
    pos = g.Position(latitude=lat, longitude=lon, bearing=bearing)
    pos_bytes = pos.SerializeToString()
    if track_dir is not None:
        pos_bytes += field_varint(1007, track_dir)
    vp_bytes += field_bytes(2, pos_bytes)
    desc = g.VehicleDescriptor()
    desc.id = vehicle_id
    if label is not None:
        desc.label = label
    desc_bytes = desc.SerializeToString()
    if tfnsw_desc:
        desc_bytes += field_bytes(1007, tfnsw_desc)
    vp_bytes += field_bytes(8, desc_bytes)
    for car in cars:
        vp_bytes += field_bytes(1007, car)
    return field_bytes(2, field_bytes(1, entity_id.encode()) + field_bytes(4, vp_bytes))

header = g.FeedHeader(gtfs_realtime_version="2.0", timestamp=T0)
out = field_bytes(1, header.SerializeToString())

cars = []
for i in range(8):
    car = field_bytes(1, str(2300 + i).encode())      # invented inner field 1: name (a car number)
    car += field_varint(2, i + 1)                      # invented inner field 2: position_in_consist
    car += field_varint(3, 1 if i != 5 else 3)         # invented inner field 3: occupancy
    if i == 3: car += field_varint(4, 1)               # invented inner field 4: quiet carriage
    if i == 6: car += field_varint(5, 2)               # invented inner field 5: toilet type
    cars.append(car)
tfnsw_desc = field_bytes(1, b"A") + field_varint(2, 1) + field_varint(3, 1)  # invented: model string, aircon, wheelchair

# A train with a consist, an eastbound bearing and track direction 1, 20 s old.
out += vehicle_entity("v1", "A123", "id1", "A12", -33.87, 151.2, 90.0, T0 - 20, 1, 1, tfnsw_desc, cars)
# A second train, with no label sent, west-bound, 70 s old, a four-car consist.
out += vehicle_entity("v2", "H456", "id2", None, -33.9, 151.0, 270.0, T0 - 70, 2, 2, tfnsw_desc, cars[:4])
# A bus: empty label, no occupancy, no extensions.
out += vehicle_entity("v3", "bus-1", "b1", "", -33.8, 151.1, 10.0, T0 - 5, None, None, None, [])
# A vehicle with no trip and no timestamp.
out += vehicle_entity("v4", "", "id4", "X1", -33.0, 151.0, 0.0, 0, None, None, None, [])
# An entity that is not a vehicle (a trip update only).
tu = g.FeedEntity(id="t1")
tu.trip_update.trip.trip_id = "A123"
out += field_bytes(2, tu.SerializeToString())

open("sample-vehicle-positions.pb", "wb").write(out)
print(len(out), "bytes")
