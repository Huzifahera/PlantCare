from django.test import TestCase, override_settings
from rest_framework.test import APIClient


class HealthCheckTests(TestCase):
    """Tests for the public /api/health/ system status endpoint."""

    def setUp(self):
        self.client = APIClient()

    @override_settings(HF_TOKEN='test-token-value')
    def test_health_check_reports_ok_and_ai_configured(self):
        response = self.client.get('/api/health/')
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(data['status'], 'ok')
        self.assertEqual(data['database'], 'connected')
        self.assertTrue(data['ai_configured'])
        self.assertNotIn('test-token-value', str(data))

    @override_settings(HF_TOKEN='')
    def test_health_check_reports_ai_unconfigured_when_token_missing(self):
        response = self.client.get('/api/health/')
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(data['status'], 'ok')
        self.assertEqual(data['database'], 'connected')
        self.assertFalse(data['ai_configured'])
