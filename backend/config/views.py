from django.conf import settings
from django.db import connection
from rest_framework import status
from rest_framework.permissions import AllowAny
from rest_framework.response import Response
from rest_framework.views import APIView


class HealthCheckView(APIView):
    """Public health check reporting database connectivity and AI configuration state."""

    permission_classes = [AllowAny]
    authentication_classes = []

    def get(self, request):
        db_ok = True
        try:
            connection.ensure_connection()
        except Exception:
            db_ok = False

        ai_configured = bool(getattr(settings, 'HF_TOKEN', '').strip())
        payload = {
            'status': 'ok' if db_ok else 'degraded',
            'database': 'connected' if db_ok else 'error',
            'ai_configured': ai_configured,
        }
        http_status = status.HTTP_200_OK if db_ok else status.HTTP_503_SERVICE_UNAVAILABLE
        return Response(payload, status=http_status)
