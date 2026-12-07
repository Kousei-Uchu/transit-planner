"""
Writes sample-vehicles-1007.pb with the REAL TfNSW proto build: generate the bindings from TfNSW's own
gtfs-realtime_1007_extension.proto (open data portal, login needed; not stored in this repository), then run this script next to them:

    pip install grpcio-tools
    python3 -m grpc_tools.protoc -I. --python_out=. gtfs-realtime_1007_extension.proto
    python3 make-vehicles-1007-fixture.py

This checks decode-vehicles.ts's inline schema (field numbers and the 1007 extensions) against the official definition.
The values mimic what check-vehicles saw on 7 December 2026: Sydney Trains with positions and per-car occupancy but no names or flags,
Metro with car type names and explicit false and NONE flags, a bus with a model string, and a vehicle with a timestamp of 0.
"""
import gtfs_realtime_1007_extension_pb2 as g

T0 = 1796601600
f = g.FeedMessage()
f.header.gtfs_realtime_version = "2.0"
f.header.timestamp = T0

def vehicle(entity_id, trip_id, vid, label, model, lat, lon, bearing, ts, occ, aircon=True, wheel=1):
    e = f.entity.add()
    e.id = entity_id
    v = e.vehicle
    if trip_id:
        v.trip.trip_id = trip_id
    v.trip.start_date = "20261207"
    v.position.latitude, v.position.longitude, v.position.bearing, v.position.speed = lat, lon, bearing, 12.5
    v.vehicle.id = vid
    if label is not None:
        v.vehicle.label = label
    d = v.vehicle.Extensions[g.tfnsw_vehicle_descriptor]
    d.air_conditioned = aircon
    d.wheelchair_accessible = wheel
    d.vehicle_model = model
    v.timestamp = ts
    v.stop_id = "2000001"
    if occ is not None:
        v.occupancy_status = occ
    return v

# Sydney Trains: 8 cars, position and occupancy only (no name, no flags). Set type letter "A" as the model.
v = vehicle("v1", "139K.959.152.12.A.8.92903875", "1484.8388.8413.8054", "12:54 Central Station to Rhodes Station ", "A", -33.87, 151.2, 90.0, T0 - 20, 1)
for i in range(8):
    c = v.Extensions[g.consist].add()
    c.position_in_consist = i + 1
    c.occupancy_status = 1 if i != 5 else 3
v.position.Extensions[g.track_direction] = g.DOWN

# Metro: 6 cars named by type, position 0, explicit false and NONE flags.
v = vehicle("v2", "0273-001-125-006:1000", "RS012", "RS012", "Alstom Metropolis", -33.8, 151.0, 270.0, T0 - 9, 2, wheel=1)
for i, name in enumerate(["DTC1", "MPC1", "MC1", "MC2", "MPC2", "DTC2"]):
    c = v.Extensions[g.consist].add()
    c.name = name
    c.position_in_consist = 0
    c.occupancy_status = 1
    c.quiet_carriage = False
    c.toilet = g.CarriageDescriptor.NONE
    c.luggage_rack = False

# A car with real flags (as TfNSW's own documentation describes): quiet, accessible toilet, luggage rack, departure occupancy.
v = vehicle("v3", "D1.TEST", "setX", "test", "D", -33.0, 151.0, 0.0, T0 - 30, None)
c = v.Extensions[g.consist].add()
c.name = "B"
c.position_in_consist = 2
c.quiet_carriage = True
c.toilet = g.CarriageDescriptor.ACCESSIBLE
c.luggage_rack = True
c.departure_occupancy_status = g.CarriageDescriptor.FULL

# A bus: model string, no consist, no occupancy.
vehicle("v4", "2287482", "43054_219910916_2459_438X", "1047", "Custom Denning~ELEMENT2P1~Custom Bus~ELE", -33.9, 151.1, 10.0, T0 - 5, None, wheel=0)
# A vehicle with a timestamp of 0 (seen on real Sydney Trains).
vehicle("v5", "NonTimetabled.S896", "WOLL-440-435", None, "T", -34.4, 150.9, 180.0, 0, None)
# No trip id: cannot be matched.
vehicle("v6", None, "x", None, "T", -33.5, 151.0, 0.0, T0, None)
# A deleted entity.
e = f.entity.add(); e.id = "gone"; e.is_deleted = True
# An entity that is not a vehicle (trip update only).
e = f.entity.add(); e.id = "t1"; e.trip_update.trip.trip_id = "139K.959.152.12.A.8.92903875"

open("sample-vehicles-1007.pb", "wb").write(f.SerializeToString())
print(len(f.SerializeToString()), "bytes")
