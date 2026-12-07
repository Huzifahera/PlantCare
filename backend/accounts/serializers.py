from django.contrib.auth import get_user_model
from django.contrib.auth.password_validation import validate_password
from django.db import transaction
from rest_framework import serializers

from .json_store import create_json_user, find_user_by_email, find_user_by_username
from .models import UserProfile

User = get_user_model()


class RegisterSerializer(serializers.ModelSerializer):
    """Serializer for registering a new user in the JSON store and initializing UserProfile."""

    email = serializers.EmailField(required=False, allow_blank=True, default='')
    password = serializers.CharField(
        write_only=True,
        required=True,
        style={'input_type': 'password'},
    )

    class Meta:
        model = User
        fields = ['id', 'username', 'email', 'password']
        read_only_fields = ['id']

    def validate_username(self, value):
        """Ensure usernames are non-empty and unique (case-insensitive) across JSON store and DB."""
        cleaned = (value or '').strip()
        if not cleaned:
            raise serializers.ValidationError('Username cannot be empty.')
        if find_user_by_username(cleaned) or User.objects.filter(username__iexact=cleaned).exists():
            raise serializers.ValidationError('A user with that username already exists.')
        return cleaned

    def validate_email(self, value):
        """Ensure email addresses are unique (case-insensitive) when provided."""
        normalized_email = (value or '').strip().lower()
        if not normalized_email:
            return ''
        if find_user_by_email(normalized_email) or User.objects.filter(email__iexact=normalized_email).exists():
            raise serializers.ValidationError(
                'A user with this email address already exists.'
            )
        return normalized_email

    def validate_password(self, value):
        """Validate password strength using Django's configured validators."""
        validate_password(value)
        return value

    def create(self, validated_data):
        """Persist hashed credentials to users.json and create associated Django User & UserProfile."""
        username = validated_data['username']
        email = validated_data.get('email', '')
        raw_password = validated_data['password']

        try:
            create_json_user(username=username, email=email, raw_password=raw_password)
        except ValueError as exc:
            raise serializers.ValidationError({'detail': str(exc)}) from exc

        with transaction.atomic():
            user = User.objects.create_user(
                username=username,
                email=email,
                password=raw_password,
            )
            UserProfile.objects.create(user=user)
        return user


class UserProfileSerializer(serializers.ModelSerializer):
    """Serializer for viewing and updating authenticated user profile data."""

    username = serializers.CharField(source='user.username', read_only=True)
    email = serializers.EmailField(source='user.email', read_only=True)

    class Meta:
        model = UserProfile
        fields = [
            'id',
            'username',
            'email',
            'full_name',
            'phone_number',
            'location',
            'profile_image',
            'favorite_plant_ids',
            'created_at',
            'updated_at',
        ]
        # Protect account identity and system timestamps from client modification
        read_only_fields = [
            'id',
            'username',
            'email',
            'created_at',
            'updated_at',
        ]
