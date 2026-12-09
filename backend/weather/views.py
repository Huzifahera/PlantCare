from django.db.models import Q
import requests
from rest_framework import mixins, status, viewsets
from rest_framework.permissions import AllowAny, IsAuthenticated
from rest_framework.response import Response
from rest_framework.views import APIView

from config.permissions import IsWeatherRecordAccessible
from plants.models import Plant

from .models import WeatherRecord
from .serializers import WeatherRecordSerializer
from .services import fetch_open_meteo_weather, generate_care_recommendations


class WeatherRecordViewSet(
    mixins.CreateModelMixin,
    mixins.RetrieveModelMixin,
    mixins.ListModelMixin,
    viewsets.GenericViewSet,
):
    """API for creating, listing, and retrieving weather records."""

    serializer_class = WeatherRecordSerializer
    permission_classes = [IsAuthenticated, IsWeatherRecordAccessible]

    def get_queryset(self):
        queryset = (
            WeatherRecord.objects.select_related('plant')
            .filter(Q(plant__user=self.request.user) | Q(plant__isnull=True))
            .order_by('-recorded_at')
        )
        plant_id = self.request.query_params.get('plant')
        if plant_id is not None:
            queryset = queryset.filter(plant_id=plant_id)
        return queryset


class WeatherRecommendationsView(APIView):
    """Fetch live Open-Meteo weather and return rule-based plant care recommendations."""

    permission_classes = [AllowAny]

    def get(self, request):
        requested_location = (request.query_params.get('location') or '').strip()
        plant_id = request.query_params.get('plant_id')

        plant_names: list[str] = []
        plant_types: list[str] = []
        plants_info: list[dict[str, str]] = []
        resolved_location = requested_location

        if request.user and request.user.is_authenticated:
            user_plants = Plant.objects.filter(user=request.user).order_by('-date_added')
            if plant_id:
                selected = user_plants.filter(id=plant_id).first()
                if selected:
                    plant_names = [selected.plant_name]
                    plant_types = [selected.plant_type]
                    plants_info = [{
                        'plant_name': selected.plant_name,
                        'plant_type': selected.plant_type,
                        'health_status': selected.health_status,
                        'location': selected.location,
                    }]
                    if not resolved_location and selected.location:
                        resolved_location = selected.location
            else:
                for p in user_plants[:10]:
                    plant_names.append(p.plant_name)
                    plant_types.append(p.plant_type)
                    plants_info.append({
                        'plant_name': p.plant_name,
                        'plant_type': p.plant_type,
                        'health_status': p.health_status,
                        'location': p.location,
                    })
                    if not resolved_location and p.location:
                        resolved_location = p.location

            if not resolved_location:
                profile = getattr(request.user, 'profile', None)
                if profile and profile.location:
                    resolved_location = profile.location

        try:
            weather = fetch_open_meteo_weather(resolved_location or None)
        except requests.RequestException as exc:
            return Response(
                {
                    'detail': 'Unable to fetch live weather data from Open-Meteo right now.',
                    'error': str(exc),
                },
                status=status.HTTP_503_SERVICE_UNAVAILABLE,
            )

        recommendations = generate_care_recommendations(
            weather=weather,
            plant_names=plant_names,
            plant_types=plant_types,
            plants_info=plants_info,
        )

        return Response(
            {
                'weather': weather,
                'recommendations': recommendations,
            },
            status=status.HTTP_200_OK,
        )
