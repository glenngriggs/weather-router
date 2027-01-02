"""Real channels that must stay open, and real shoals that must be closed."""

from dataclasses import dataclass

from weather_router_map.coast import Place


@dataclass(frozen=True)
class Channel:
    """Open at every level up to the deepest one, as the charts have it."""

    name: str
    start: Place
    finish: Place
    deepest_level_m: float = 3.6


@dataclass(frozen=True)
class Shoal:
    """An area with shoals. Every sounding in it that is too shallow must be closed."""

    name: str
    west_deg: float
    south_deg: float
    east_deg: float
    north_deg: float


def _channel(
    name: str,
    start: tuple[float, float],
    finish: tuple[float, float],
    deepest_level_m: float = 3.6,
) -> Channel:
    return Channel(name, Place(name, *start), Place(name, *finish), deepest_level_m)


CHANNELS = (
    _channel("Straits of Mackinac", (45.80, -84.95), (45.87, -84.55)),
    _channel("Grays Reef Passage", (45.70, -85.17), (45.85, -85.17)),
    # NOAA charts parts of this one at 2.4 and 3.1 meters.
    _channel("Sturgeon Bay canal", (44.77, -87.27), (44.93, -87.50), deepest_level_m=1.8),
    _channel("Port Huron, into the St Clair River", (43.10, -82.40), (42.96, -82.42)),
    _channel("Detroit River", (42.354, -82.93), (42.00, -83.13)),
    _channel("St Marys River below the locks", (46.35, -84.2135), (45.93, -83.90)),
    _channel("Chicago, off the harbor to the lake", (41.89, -87.58), (41.95, -87.40)),
    _channel("The Race", (41.20, -72.15), (41.24, -71.90)),
    _channel("Hell Gate, East River", (40.70, -74.00), (40.80, -73.83)),
    _channel("New York, Ambrose Channel", (40.45, -73.80), (40.66, -74.04)),
    _channel("Boston, President Roads", (42.35, -70.85), (42.34, -70.98)),
    _channel("Cape Cod Canal", (41.66, -70.72), (41.80, -70.45)),
    _channel("Nantucket Sound, main channel", (41.47, -70.58), (41.55, -69.94)),
    _channel("Chesapeake and Delaware Canal", (39.43, -76.03), (39.55, -75.55)),
    _channel("Chesapeake Bay, main channel", (36.95, -75.97), (38.96, -76.39)),
    _channel("Delaware Bay, main channel", (38.80, -75.00), (39.55, -75.55)),
    _channel("Beaufort Inlet", (34.63, -76.68), (34.71, -76.69)),
    _channel("Charleston entrance", (32.70, -79.75), (32.76, -79.90)),
    _channel("Port Everglades", (26.09, -80.08), (26.092, -80.115)),
    _channel("Government Cut, Miami", (25.75, -80.09), (25.7745, -80.163)),
    # Closed at 6 feet, because the charts have 3 to 6 feet on the way.
    _channel("Barnes Sound to Card Sound", (25.2578, -80.3765), (25.2893, -80.3581), 0.9),
    _channel("Florida Bay off Key Largo", (25.0618, -80.5295), (25.0785, -80.5958), 0.9),
    _channel("Hawk Channel, Key Largo to Marathon", (25.03, -80.41), (24.68, -81.03)),
    _channel("Key West, main ship channel", (24.45, -81.80), (24.555, -81.815)),
    _channel("Tampa Bay, main channel", (27.60, -82.90), (27.78, -82.52)),
    _channel("Mississippi, Southwest Pass", (28.88, -89.44), (29.16, -89.255)),
    _channel("Galveston entrance", (29.32, -94.60), (29.36, -94.78)),
    _channel("San Juan entrance", (18.49, -66.13), (18.452, -66.105)),
    _channel("San Diego entrance", (32.62, -117.24), (32.71, -117.18)),
    _channel("Golden Gate", (37.77, -122.62), (37.83, -122.42)),
    _channel("Columbia River entrance", (46.23, -124.15), (46.20, -123.85)),
    _channel("Strait of Juan de Fuca", (48.45, -124.60), (48.22, -123.00)),
    _channel("Haro Strait", (48.40, -123.17), (48.72, -123.19)),
    _channel("Cattle Pass", (48.40, -122.97), (48.52, -122.96)),
    _channel("Admiralty Inlet", (48.22, -122.85), (47.70, -122.44)),
    _channel("Wrangell Narrows", (56.51, -132.97), (56.84, -132.93)),
    _channel("Honolulu entrance", (21.28, -157.88), (21.305, -157.87)),
)
SHOALS = (
    Shoal("Grays Reef and Waugoshance", -85.40, 45.70, -84.98, 45.90),
    Shoal("Nantucket Shoals", -70.05, 40.95, -69.60, 41.35),
    Shoal("Frying Pan Shoals", -78.00, 33.50, -77.75, 33.84),
    Shoal("Florida Bay", -80.95, 24.90, -80.50, 25.15),
    Shoal("Featherbed Bank, Biscayne Bay", -80.30, 25.49, -80.21, 25.54),
    Shoal("Flats northwest of Key West", -81.95, 24.57, -81.82, 24.66),
)

NOT_CHARTED = (
    Place("Toronto", 43.62, -79.37),
    Place("Kingston, Ontario", 44.20, -76.50),
    Place("Georgian Bay", 45.10, -80.30),
)
