from django.conf import settings
from django.contrib import admin
from django.urls import include, path, re_path
from django.views.generic import TemplateView
from django.views.static import serve

from .views import HealthCheckView

urlpatterns = [
    path('', TemplateView.as_view(template_name='index.html'), name='frontend-home'),
    path('admin/', admin.site.urls),
    path('api/health/', HealthCheckView.as_view(), name='health-check'),
    path('api/accounts/', include('accounts.urls')),
    path('api/plants/', include('plants.urls')),
    path('api/diagnosis/', include('diagnosis.urls')),
    path('api/plant-health/', include('plant_health.urls')),
    path('api/weather/', include('weather.urls')),
    path('api/reminders/', include('reminders.urls')),
    path('api/chatbot/', include('chatbot.urls')),
    re_path(r'^css/(?P<path>.*)$', serve, {'document_root': settings.FRONTEND_DIR / 'css'}),
    re_path(r'^js/(?P<path>.*)$', serve, {'document_root': settings.FRONTEND_DIR / 'js'}),
    re_path(r'^assets/(?P<path>.*)$', serve, {'document_root': settings.FRONTEND_DIR / 'assets'}),
    re_path(r'^media/(?P<path>.*)$', serve, {'document_root': settings.MEDIA_ROOT}),
]
