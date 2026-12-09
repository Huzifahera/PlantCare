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
) -> list[dict[str, str]]:
    """Generate rule-based plant care recommendations tailored to Bangladesh weather."""
    recommendations: list[dict[str, str]] = []

    temp = weather.get('temperature')
    humidity = weather.get('humidity')
    rainfall = weather.get('rainfall') or 0.0
    precip_prob = weather.get('precipitation_probability') or 0
    wind = weather.get('wind_speed') or 0.0
    uv = weather.get('uv_index') or 0.0

    names_preview = ', '.join((plant_names or [])[:3])
    has_outdoor = any(
        (t or '').lower() in {'outdoor', 'vegetable', 'fruit', 'flower', 'herb'}
        for t in (plant_types or [])
    )

    # Rain & watering rules
    if rainfall >= 2.0 or precip_prob >= 65:
        recommendations.append({
            'category': 'watering',
            'severity': 'info',
            'title': 'Skip Outdoor Watering & Check Drainage',
            'detail': (
                f'Rain is expected ({rainfall} mm, {precip_prob}% probability). '
                'Pause outdoor watering and clear saucer/pot drainage holes to prevent root rot.'
            ),
        })
    elif temp is not None and temp >= 34:
        recommendations.append({
            'category': 'watering',
            'severity': 'warning',
            'title': 'High Heat: Water Early Morning or Evening',
            'detail': (
                f'At {temp}°C, soil dries rapidly. Water deeply before 8 AM or after 5 PM '
                'and mulch topsoil to reduce evaporation.'
            ),
        })
    elif temp is not None and temp <= 15:
        recommendations.append({
            'category': 'watering',
            'severity': 'info',
            'title': 'Cool Weather: Reduce Watering Frequency',
            'detail': (
                f'Cool temperatures ({temp}°C) slow evaporation. Let the top 2 inches of soil '
                'dry before watering again.'
            ),
        })
    else:
        recommendations.append({
            'category': 'watering',
            'severity': 'ok',
            'title': 'Balanced Watering Conditions',
            'detail': 'Check soil moisture with your finger 2 inches deep before watering today.',
        })

    # UV & sunlight rules
    if uv >= 7.0:
        recommendations.append({
            'category': 'sunlight',
            'severity': 'warning',
            'title': 'High UV Alert: Protect Sensitive Foliage',
            'detail': (
                f'UV index is {uv}. Move tender indoor/balcony plants out of harsh midday sun '
                '(11 AM–3 PM) or use a 50% shade net.'
            ),
        })

    # Humidity & fungal disease rules (critical in Bangladesh monsoon)
    if humidity is not None and humidity >= 80:
        recommendations.append({
            'category': 'humidity',
            'severity': 'warning',
            'title': 'High Humidity: Watch for Fungal Spots',
            'detail': (
                f'Humidity is {humidity}%. Space pots for airflow, avoid misting leaves, '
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

    # Wind protection rules
    if wind >= 25.0:
        recommendations.append({
            'category': 'wind',
            'severity': 'warning',
            'title': 'Strong Winds: Secure Rooftop & Balcony Pots',
            'detail': (
                f'Wind speed is {wind} km/h. Stake tall vegetable/fruit stems and move '
                'lightweight pots to a sheltered corner.'
            ),
        })

    # Personalization note when user has plants
    if names_preview:
        scope = 'outdoor, vegetable, and balcony plants' if has_outdoor else 'garden plants'
        recommendations.append({
            'category': 'garden',
            'severity': 'ok',
            'title': f'Tailored for Your Garden ({names_preview})',
            'detail': (
                f'Conditions in {weather.get("location", "your area")} have been evaluated for your {scope}.'
            ),
        })

    return recommendations
