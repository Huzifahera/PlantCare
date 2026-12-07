from django.contrib.auth import get_user_model
from rest_framework.test import APITestCase

from .models import UserProfile
from .serializers import RegisterSerializer, UserProfileSerializer

User = get_user_model()


class AccountsSerializerTests(APITestCase):
    """Tests for RegisterSerializer and UserProfileSerializer."""

    def setUp(self):
        self._tmp_dir = tempfile.TemporaryDirectory()
        self._override = override_settings(USERS_JSON_PATH=str(Path(self._tmp_dir.name) / 'users.json'))
        self._override.enable()

    def tearDown(self):
        self._override.disable()
        self._tmp_dir.cleanup()

    def test_user_registration_with_valid_data(self):
        """Valid registration creates a User and an associated UserProfile."""
        data = {
            'username': 'plantlover',
            'email': 'PlantLover@Example.com',
            'password': 'StrongPassword!2026',
        }
        serializer = RegisterSerializer(data=data)
        self.assertTrue(serializer.is_valid(), serializer.errors)
        user = serializer.save()

        self.assertEqual(user.username, 'plantlover')
        self.assertEqual(user.email, 'plantlover@example.com')
        self.assertTrue(UserProfile.objects.filter(user=user).exists())

    def test_duplicate_email_registration_rejected(self):
        """Registration rejects duplicate emails regardless of case."""
        User.objects.create_user(
            username='existing_user',
            email='duplicate@example.com',
            password='StrongPassword!2026',
        )
        serializer = RegisterSerializer(
            data={
                'username': 'new_user',
                'email': 'DUPLICATE@example.com',
                'password': 'StrongPassword!2026',
            }
        )
        self.assertFalse(serializer.is_valid())
        self.assertIn('email', serializer.errors)

    def test_password_hashing_and_write_only_behavior(self):
        """Password is hashed in DB and never exposed in serialized output."""
        raw_password = 'StrongPassword!2026'
        serializer = RegisterSerializer(
            data={
                'username': 'secureuser',
                'email': 'secure@example.com',
                'password': raw_password,
            }
        )
        self.assertTrue(serializer.is_valid(), serializer.errors)
        user = serializer.save()

        self.assertNotEqual(user.password, raw_password)
        self.assertTrue(user.check_password(raw_password))
        self.assertNotIn('password', serializer.data)

    def test_user_profile_serialization_and_protected_fields(self):
        """Profile updates allowed fields while protecting account identity fields."""
        user = User.objects.create_user(
            username='alice',
            email='alice@example.com',
            password='StrongPassword!2026',
        )
        other_user = User.objects.create_user(
            username='bob',
            email='bob@example.com',
            password='StrongPassword!2026',
        )
        profile = UserProfile.objects.create(user=user)

        serializer = UserProfileSerializer(
            profile,
            data={
                'full_name': 'Alice Green',
                'phone_number': '01711111111',
                'location': 'Dhaka',
                'username': 'tampered_name',
                'email': 'tampered@example.com',
                'user': other_user.id,
            },
            partial=True,
        )
        self.assertTrue(serializer.is_valid(), serializer.errors)
        updated = serializer.save()

        self.assertEqual(updated.full_name, 'Alice Green')
        self.assertEqual(updated.phone_number, '01711111111')
        self.assertEqual(updated.location, 'Dhaka')
        self.assertEqual(updated.user_id, user.id)
        self.assertEqual(updated.user.username, 'alice')
        self.assertEqual(updated.user.email, 'alice@example.com')
        self.assertEqual(serializer.data['username'], 'alice')
        self.assertEqual(serializer.data['email'], 'alice@example.com')


import io
import tempfile
from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import override_settings
from django.urls import reverse
from PIL import Image
from rest_framework import status


def _make_avatar_image(name='avatar.png'):
    buf = io.BytesIO()
    Image.new('RGB', (20, 20), color='teal').save(buf, format='PNG')
    buf.seek(0)
    return SimpleUploadedFile(name, buf.read(), content_type='image/png')


class AccountsAPITests(APITestCase):
    """End-to-end API tests for registration, JWT auth, and user profile."""

    def setUp(self):
        self._tmp_dir = tempfile.TemporaryDirectory()
        self._override = override_settings(USERS_JSON_PATH=str(Path(self._tmp_dir.name) / 'users.json'))
        self._override.enable()
        self.register_url = reverse('accounts:register')
        self.login_url = reverse('accounts:token_obtain_pair')
        self.refresh_url = reverse('accounts:token_refresh')
        self.profile_url = reverse('accounts:profile')

    def tearDown(self):
        self._override.disable()
        self._tmp_dir.cleanup()

    def test_register_login_and_refresh_flow(self):
        """Public register, JWT login, and token refresh work end-to-end."""
        reg_resp = self.client.post(
            self.register_url,
            {
                'username': 'api_user',
                'email': 'api_user@example.com',
                'password': 'StrongPassword!2026',
            },
            format='json',
        )
        self.assertEqual(reg_resp.status_code, status.HTTP_201_CREATED)
        self.assertNotIn('password', reg_resp.data)

        login_resp = self.client.post(
            self.login_url,
            {'username': 'api_user', 'password': 'StrongPassword!2026'},
            format='json',
        )
        self.assertEqual(login_resp.status_code, status.HTTP_200_OK)
        self.assertIn('access', login_resp.data)
        self.assertIn('refresh', login_resp.data)

        refresh_resp = self.client.post(
            self.refresh_url,
            {'refresh': login_resp.data['refresh']},
            format='json',
        )
        self.assertEqual(refresh_resp.status_code, status.HTTP_200_OK)
        self.assertIn('access', refresh_resp.data)

    def test_profile_requires_authentication(self):
        """Unauthenticated requests to profile endpoint return 401."""
        response = self.client.get(self.profile_url)
        self.assertEqual(response.status_code, status.HTTP_401_UNAUTHORIZED)

    def test_profile_retrieve_update_and_image_upload(self):
        """Authenticated user can retrieve and update profile with image upload."""
        self.client.post(
            self.register_url,
            {
                'username': 'img_user',
                'email': 'img_user@example.com',
                'password': 'StrongPassword!2026',
            },
            format='json',
        )
        login_resp = self.client.post(
            self.login_url,
            {'username': 'img_user', 'password': 'StrongPassword!2026'},
            format='json',
        )
        access = login_resp.data['access']
        self.client.credentials(HTTP_AUTHORIZATION=f'Bearer {access}')

        get_resp = self.client.get(self.profile_url)
        self.assertEqual(get_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(get_resp.data['username'], 'img_user')

        with tempfile.TemporaryDirectory() as tmp_media:
            with override_settings(MEDIA_ROOT=tmp_media):
                patch_resp = self.client.patch(
                    self.profile_url,
                    {
                        'full_name': 'Api User',
                        'location': 'Dhaka',
                        'profile_image': _make_avatar_image(),
                    },
                    format='multipart',
                )
        self.assertEqual(patch_resp.status_code, status.HTTP_200_OK)
        self.assertEqual(patch_resp.data['full_name'], 'Api User')
        self.assertTrue(patch_resp.data['profile_image'])


import json
from pathlib import Path


class JsonUserStoreAuthTests(APITestCase):
    """Comprehensive tests for local JSON-file registration and login flows."""

    def setUp(self):
        self.tmp_dir = tempfile.TemporaryDirectory()
        self.users_json = Path(self.tmp_dir.name) / 'users.json'
        self.register_url = reverse('accounts:register')
        self.login_url = reverse('accounts:token_obtain_pair')
        self.profile_url = reverse('accounts:profile')

    def tearDown(self):
        self.tmp_dir.cleanup()

    def test_register_two_users_hash_passwords_and_reject_duplicates(self):
        with override_settings(USERS_JSON_PATH=str(self.users_json)):
            r1 = self.client.post(
                self.register_url,
                {'username': 'garden_one', 'password': 'StrongPassword!2026'},
                format='json',
            )
            self.assertEqual(r1.status_code, status.HTTP_201_CREATED)

            r2 = self.client.post(
                self.register_url,
                {'username': 'garden_two', 'email': 'two@example.com', 'password': 'StrongPassword!2026'},
                format='json',
            )
            self.assertEqual(r2.status_code, status.HTTP_201_CREATED)

            dup = self.client.post(
                self.register_url,
                {'username': 'Garden_One', 'password': 'StrongPassword!2026'},
                format='json',
            )
            self.assertEqual(dup.status_code, status.HTTP_400_BAD_REQUEST)

            empty = self.client.post(
                self.register_url,
                {'username': '   ', 'password': ''},
                format='json',
            )
            self.assertEqual(empty.status_code, status.HTTP_400_BAD_REQUEST)

            stored = json.loads(self.users_json.read_text(encoding='utf-8'))
            self.assertEqual(len(stored), 2)
            self.assertEqual(stored[0]['username'], 'garden_one')
            self.assertNotEqual(stored[0]['password_hash'], 'StrongPassword!2026')
            self.assertTrue(stored[0]['password_hash'].startswith('pbkdf2_'))

    def test_login_valid_wrong_password_unregistered_and_empty(self):
        with override_settings(USERS_JSON_PATH=str(self.users_json)):
            self.client.post(
                self.register_url,
                {'username': 'hera_user', 'password': 'StrongPassword!2026'},
                format='json',
            )

            ok_login = self.client.post(
                self.login_url,
                {'username': 'hera_user', 'password': 'StrongPassword!2026'},
                format='json',
            )
            self.assertEqual(ok_login.status_code, status.HTTP_200_OK)
            self.assertIn('access', ok_login.data)
            self.assertIn('refresh', ok_login.data)

            # Verify access token works for authenticated profile endpoint
            self.client.credentials(HTTP_AUTHORIZATION=f"Bearer {ok_login.data['access']}")
            prof = self.client.get(self.profile_url)
            self.assertEqual(prof.status_code, status.HTTP_200_OK)

            bad_pw = self.client.post(
                self.login_url,
                {'username': 'hera_user', 'password': 'WrongPassword!123'},
                format='json',
            )
            self.assertEqual(bad_pw.status_code, status.HTTP_401_UNAUTHORIZED)

            unknown = self.client.post(
                self.login_url,
                {'username': 'nobody_here', 'password': 'StrongPassword!2026'},
                format='json',
            )
            self.assertEqual(unknown.status_code, status.HTTP_401_UNAUTHORIZED)

            empty = self.client.post(
                self.login_url,
                {'username': '', 'password': ''},
                format='json',
            )
            self.assertEqual(empty.status_code, status.HTTP_400_BAD_REQUEST)

    def test_login_rehydrates_from_json_after_db_reset(self):
        with override_settings(USERS_JSON_PATH=str(self.users_json)):
            self.client.post(
                self.register_url,
                {'username': 'persist_user', 'password': 'StrongPassword!2026'},
                format='json',
            )
            # Simulate DB reset while users.json remains intact
            User.objects.filter(username='persist_user').delete()
            self.assertFalse(User.objects.filter(username='persist_user').exists())

            resp = self.client.post(
                self.login_url,
                {'username': 'persist_user', 'password': 'StrongPassword!2026'},
                format='json',
            )
            self.assertEqual(resp.status_code, status.HTTP_200_OK)
            self.assertTrue(User.objects.filter(username='persist_user').exists())
