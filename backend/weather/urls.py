from django.urls import include, path
from rest_framework.routers import DefaultRouter

from .views import WeatherRecommendationsView, WeatherRecordViewSet

app_name = 'weather'

router = DefaultRouter()
router.register(r'', WeatherRecordViewSet, basename='weatherrecord')

urlpatterns = [
    path('recommendations/', WeatherRecommendationsView.as_view(), name='weather-recommendations'),
    path('', include(router.urls)),
]
