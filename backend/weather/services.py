"""Open-Meteo weather fetching and rule-based plant care recommendations."""

from __future__ import annotations

import logging
from typing import Any

import requests

logger = logging.getLogger(__name__)

OPEN_METEO_GEOCODE_URL = 'https://geocoding-api.open-meteo.com/v1/search'
OPEN_METEO_FORECAST_URL = 'https://api.open-meteo.com/v1/forecast'
REQUEST_TIMEOUT_SECONDS = 8

DEFAULT_LOCATION_NAME = 'Dhaka, Bangladesh'

# Fast lookup for major Bangladeshi cities when geocoding is unavailable or ambiguous.
BANGLADESH_CITY_COORDS: dict[str, tuple[float, float, str]] = {
    'dhaka': (23.8103, 90.4125, 'Dhaka, Bangladesh'),
    'chattogram': (22.3569, 91.7832, 'Chattogram, Bangladesh'),
    'chittagong': (22.3569, 91.7832, 'Chattogram, Bangladesh'),
    'sylhet': (24.8949, 91.8687, 'Sylhet, Bangladesh'),
    'rajshahi': (24.3745, 88.6042, 'Rajshahi, Bangladesh'),
    'khulna': (22.8456, 89.5403, 'Khulna, Bangladesh'),
    'barishal': (22.7010, 90.3535, 'Barishal, Bangladesh'),
    'barisal': (22.7010, 90.3535, 'Barishal, Bangladesh'),
    'rangpur': (25.7439, 89.2752, 'Rangpur, Bangladesh'),
    'mymensingh': (24.7471, 90.4203, 'Mymensingh, Bangladesh'),
    'cumilla': (23.4607, 91.1809, 'Cumilla, Bangladesh'),
    'comilla': (23.4607, 91.1809, 'Cumilla, Bangladesh'),
}

WMO_WEATHER_LABELS: dict[int, str] = {
    0: 'Clear Sky',
    1: 'Mainly Clear',
    2: 'Partly Cloudy',
    3: 'Overcast',
    45: 'Foggy',
    48: 'Depositing Rime Fog',
    51: 'Light Drizzle',
    53: 'Moderate Drizzle',
    55: 'Dense Drizzle',
    61: 'Slight Rain',
    63: 'Moderate Rain',
    65: 'Heavy Rain',
    71: 'Slight Snow',
    80: 'Slight Rain Showers',
    81: 'Moderate Rain Showers',
    82: 'Violent Rain Showers',
    95: 'Thunderstorm',
    96: 'Thunderstorm with Hail',
    99: 'Heavy Thunderstorm',
}


def resolve_coordinates(location_query: str | None) -> dict[str, Any]:
    """Resolve a city/location string to latitude, longitude, and display name."""
    cleaned = (location_query or '').strip()
    if not cleaned:
        lat, lon, label = BANGLADESH_CITY_COORDS['dhaka']
        return {'latitude': lat, 'longitude': lon, 'location': label, 'source': 'default'}

    key = cleaned.split(',')[0].strip().lower()
    if key in BANGLADESH_CITY_COORDS:
        lat, lon, label = BANGLADESH_CITY_COORDS[key]
        return {'latitude': lat, 'longitude': lon, 'location': label, 'source': 'bd_preset'}

    try:
        resp = requests.get(
            OPEN_METEO_GEOCODE_URL,
            params={'name': cleaned, 'count': 1, 'language': 'en', 'format': 'json'},
            timeout=REQUEST_TIMEOUT_SECONDS,
        )
        resp.raise_for_status()
        payload = resp.json()
        results = payload.get('results') or []
        if results:
            hit = results[0]
            parts = [hit.get('name'), hit.get('admin1'), hit.get('country')]
            label = ', '.join([p for p in parts if p]) or cleaned
            return {
                'latitude': float(hit['latitude']),
                'longitude': float(hit['longitude']),
                'location': label,
                'source': 'open_meteo_geocode',
            }
    except (requests.RequestException, ValueError, KeyError, TypeError) as exc:
        logger.warning('Open-Meteo geocoding failed for %r: %s', cleaned, exc)

    lat, lon, label = BANGLADESH_CITY_COORDS['dhaka']
    return {
        'latitude': lat,
        'longitude': lon,
        'location': label,
        'source': 'default_fallback',
        'requested_location': cleaned,
    }


def fetch_open_meteo_weather(location_query: str | None = None) -> dict[str, Any]:
    """Fetch current weather metrics from Open-Meteo for a resolved location."""
    geo = resolve_coordinates(location_query)

    params = {
        'latitude': geo['latitude'],
        'longitude': geo['longitude'],
        'current': (
            'temperature_2m,relative_humidity_2m,precipitation,rain,'
            'weather_code,wind_speed_10m'
        ),
        'hourly': 'precipitation_probability,uv_index',
        'daily': 'uv_index_max,precipitation_probability_max',
        'forecast_days': 1,
        'timezone': 'auto',
    }

    resp = requests.get(OPEN_METEO_FORECAST_URL, params=params, timeout=REQUEST_TIMEOUT_SECONDS)
    resp.raise_for_status()
    data = resp.json()

    current = data.get('current') or {}
    daily = data.get('daily') or {}
    hourly = data.get('hourly') or {}

    temperature = current.get('temperature_2m')
    humidity = current.get('relative_humidity_2m')
    rainfall = current.get('rain')
    if rainfall is None:
        rainfall = current.get('precipitation', 0.0)
    wind_speed = current.get('wind_speed_10m')
    weather_code = current.get('weather_code')

    precip_prob = _pick_current_hourly_or_daily(
        current_time=current.get('time'),
        hourly_times=hourly.get('time') or [],
        hourly_values=hourly.get('precipitation_probability') or [],
        daily_values=daily.get('precipitation_probability_max') or [],
        default=0,
    )
    uv_index = _pick_current_hourly_or_daily(
        current_time=current.get('time'),
        hourly_times=hourly.get('time') or [],
        hourly_values=hourly.get('uv_index') or [],
        daily_values=daily.get('uv_index_max') or [],
        default=0.0,
    )

    condition = WMO_WEATHER_LABELS.get(weather_code, 'Partly Cloudy' if weather_code is not None else 'Clear')

    return {
        'location': geo['location'],
        'requested_location': geo.get('requested_location'),
        'location_source': geo['source'],
        'latitude': geo['latitude'],
        'longitude': geo['longitude'],
        'temperature': _round_or_none(temperature, 1),
        'humidity': _round_or_none(humidity, 0),
        'rainfall': _round_or_none(rainfall, 1),
        'precipitation_probability': _round_or_none(precip_prob, 0),
        'wind_speed': _round_or_none(wind_speed, 1),
        'uv_index': _round_or_none(uv_index, 1),
        'weather_code': weather_code,
        'weather_condition': condition,
        'observed_at': current.get('time'),
    }


def _pick_current_hourly_or_daily(
    current_time: str | None,
    hourly_times: list[str],
    hourly_values: list[Any],
    daily_values: list[Any],
    default: Any,
) -> Any:
    if current_time and hourly_times and hourly_values:
        hour_prefix = current_time[:13]
        for idx, ts in enumerate(hourly_times):
            if ts.startswith(hour_prefix) and idx < len(hourly_values) and hourly_values[idx] is not None:
                return hourly_values[idx]
    if daily_values and daily_values[0] is not None:
        return daily_values[0]
    return default


def _round_or_none(value: Any, digits: int) -> float | int | None:
    if value is None:
        return None
    num = float(value)
    return int(round(num)) if digits == 0 else round(num, digits)


def generate_care_recommendations(
    weather: dict[str, Any],
    plant_names: list[str] | None = None,
    plant_types: list[str] | None = None,
    plants_info: list[dict[str, Any]] | None = None,
) -> list[dict[str, str]]:
    """Generate personalized watering, sunlight, and fertilizer suggestions from plant info, location, and weather."""
    recommendations: list[dict[str, str]] = []

    temp = weather.get('temperature')
    humidity = weather.get('humidity')
    rainfall = weather.get('rainfall') or 0.0
    precip_prob = weather.get('precipitation_probability') or 0
    wind = weather.get('wind_speed') or 0.0
    uv = weather.get('uv_index') or 0.0
    location_label = weather.get('location') or 'your area'

    info_list = list(plants_info or [])
    if not info_list and plant_names:
        for idx, name in enumerate(plant_names):
            ptype = plant_types[idx] if plant_types and idx < len(plant_types) else ''
            info_list.append({'plant_name': name, 'plant_type': ptype, 'health_status': 'healthy'})

    names_preview = ', '.join([p.get('plant_name', '') for p in info_list[:3] if p.get('plant_name')])
    type_set = {(p.get('plant_type') or '').strip().lower() for p in info_list}
    has_succulent = any(t in {'succulent', 'cactus'} for t in type_set)
    has_edible_or_outdoor = any(
        t in {'outdoor', 'vegetable', 'fruit', 'flower', 'herb', 'flowering'} for t in type_set
    )
    has_stressed_plant = any(
        (p.get('health_status') or '').lower() in {'unhealthy', 'critical'} for p in info_list
    )
    plant_context = f' for {names_preview}' if names_preview else ''

    # 1. Personalized Watering Suggestion
    if rainfall >= 2.0 or precip_prob >= 65:
        recommendations.append({
            'category': 'watering',
            'severity': 'info',
            'title': f'Watering{plant_context}: Pause Outdoor Watering',
            'detail': (
                f'In {location_label}, rain is expected ({rainfall} mm, {precip_prob}% chance). '
                'Skip watering outdoor pots/beds today and clear drainage holes to prevent root rot.'
            ),
        })
    elif temp is not None and temp >= 34:
        succulent_note = ' Keep succulents drier until soil dries completely.' if has_succulent else ''
        recommendations.append({
            'category': 'watering',
            'severity': 'warning',
            'title': f'Watering{plant_context}: Deep Morning/Evening Schedule',
            'detail': (
                f'High heat ({temp}°C) in {location_label} speeds evaporation. Water deeply before 8 AM '
                f'or after 5 PM and mulch topsoil.{succulent_note}'
            ),
        })
    elif temp is not None and temp <= 15:
        recommendations.append({
            'category': 'watering',
            'severity': 'info',
            'title': f'Watering{plant_context}: Reduce Frequency in Cool Weather',
            'detail': (
                f'Cool temperatures ({temp}°C) in {location_label} slow root uptake. '
                'Wait until the top 2 inches of soil are dry before watering.'
            ),
        })
    else:
        detail = (
            f'Mild conditions ({temp}°C, {humidity}% RH) in {location_label}. '
            'Check the top 2 inches of soil before watering'
        )
        if has_succulent:
            detail += '; allow succulents to dry thoroughly between waterings.'
        else:
            detail += '.'
        recommendations.append({
            'category': 'watering',
            'severity': 'ok',
            'title': f'Watering{plant_context}: Follow Normal Schedule',
            'detail': detail,
        })

    # 2. Personalized Sunlight Suggestion (Needs more sunlight vs Does not need direct sun)
    needs_more_sun = [
        p.get('plant_name', '')
        for p in info_list
        if (p.get('plant_type') or '').strip().lower() in {'vegetable', 'fruit', 'flower', 'outdoor', 'herb'}
    ]
    less_sun = [
        p.get('plant_name', '')
        for p in info_list
        if (p.get('plant_type') or '').strip().lower() in {'indoor', 'foliage', 'fern', 'orchid', 'general'}
    ]
    sun_parts: list[str] = []
    if needs_more_sun:
        sun_parts.append(f"Needs more sunlight: {', '.join(needs_more_sun[:4])}")
    if less_sun:
        sun_parts.append(f"Does NOT need direct sun: {', '.join(less_sun[:4])}")
    sun_breakdown = f" ({' | '.join(sun_parts)})" if sun_parts else ''

    if uv >= 7.0:
        recommendations.append({
            'category': 'sunlight',
            'severity': 'warning',
            'title': f'Sunlight{plant_context}: Shield Sensitive Plants from Peak UV',
            'detail': (
                f'UV index is high ({uv}) in {location_label}. Give tender indoor foliage bright indirect '
                f'light and use a 50% shade net from 11 AM–3 PM.{sun_breakdown}'
            ),
        })
    elif precip_prob >= 65 or (weather.get('weather_condition') or '').lower() in {'overcast', 'foggy'}:
        recommendations.append({
            'category': 'sunlight',
            'severity': 'info',
            'title': f'Sunlight{plant_context}: Move Sun-Loving Plants to Brightest Spot',
            'detail': (
                f'Cloudy/overcast skies in {location_label} reduce light intensity. Move light-loving '
                f'plants closer to bright south/east windows or open balconies.{sun_breakdown}'
            ),
        })
    else:
        if sun_parts:
            sun_detail = f"Good sunlight conditions (UV {uv}) in {location_label}. {'. '.join(sun_parts)}."
        elif has_edible_or_outdoor:
            sun_detail = f'Good sunlight conditions (UV {uv}) in {location_label}. Ensure vegetables, fruits, and sun-loving flowers receive 5–6+ hours of direct sun.'
        else:
            sun_detail = f'Good sunlight conditions (UV {uv}) in {location_label}. Keep indoor foliage in bright indirect light and rotate pots weekly.'
        recommendations.append({
            'category': 'sunlight',
            'severity': 'ok',
            'title': f'Sunlight{plant_context}: Sunlight Guide by Plant',
            'detail': sun_detail,
        })

    # 3. Personalized Fertilizer Suggestion
    if has_stressed_plant:
        recommendations.append({
            'category': 'fertilizer',
            'severity': 'warning',
            'title': f'Fertilizer{plant_context}: Pause Feeding Until Recovered',
            'detail': (
                'One or more plants are marked unhealthy/critical. Avoid chemical or heavy fertilizers '
                'until new healthy growth appears; use only light compost or clean water.'
            ),
        })
    elif rainfall >= 5.0 or precip_prob >= 75:
        recommendations.append({
            'category': 'fertilizer',
            'severity': 'info',
            'title': f'Fertilizer{plant_context}: Delay Application Before Rain',
            'detail': (
                f'Heavy rain ({precip_prob}% chance) in {location_label} will wash nutrients out of the soil. '
                'Wait for a dry day before applying liquid or granular fertilizer.'
            ),
        })
    elif temp is not None and temp >= 35:
        recommendations.append({
            'category': 'fertilizer',
            'severity': 'warning',
            'title': f'Fertilizer{plant_context}: Use Half-Strength Organic Feed Only',
            'detail': (
                f'At {temp}°C, full-strength fertilizer can burn roots. Apply diluted compost tea or '
                'half-strength liquid feed only after watering in the evening.'
            ),
        })
    else:
        fert_detail = f'Weather in {location_label} ({temp}°C) supports healthy nutrient uptake. '
        if has_edible_or_outdoor:
            fert_detail += 'Feed fruiting, flowering, and vegetable plants with balanced compost or potash every 2–3 weeks.'
        else:
            fert_detail += 'Apply a half-strength balanced houseplant fertilizer every 3–4 weeks during active growth.'
        recommendations.append({
            'category': 'fertilizer',
            'severity': 'ok',
            'title': f'Fertilizer{plant_context}: Ready for Routine Feeding',
            'detail': fert_detail,
        })

    # 4. Humidity & Wind Advisories
    if humidity is not None and humidity >= 80:
        recommendations.append({
            'category': 'humidity',
            'severity': 'warning',
            'title': 'High Humidity: Watch for Fungal Spots',
            'detail': (
                f'Humidity is {humidity}% in {location_label}. Space pots for airflow, avoid misting leaves, '
                'and water only at the root zone.'
            ),
        })
    elif humidity is not None and humidity <= 40:
        recommendations.append({
            'category': 'humidity',
            'severity': 'info',
            'title': 'Dry Air: Boost Moisture Around Tropicals',
            'detail': (
                f'Humidity is low ({humidity}%). Group tropical houseplants together or place '
                'pots on a pebble water tray.'
            ),
        })

    if wind >= 25.0:
        recommendations.append({
            'category': 'wind',
            'severity': 'warning',
            'title': 'Strong Winds: Secure Rooftop & Balcony Pots',
            'detail': (
                f'Wind speed is {wind} km/h in {location_label}. Stake tall stems and move '
                'lightweight pots to a sheltered corner.'
            ),
        })

    return recommendations
