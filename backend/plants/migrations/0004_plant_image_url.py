# Generated manually for PlantCare image_url field

from django.db import migrations, models


class Migration(migrations.Migration):

    dependencies = [
        ('plants', '0003_delete_userprofile'),
    ]

    operations = [
        migrations.AddField(
            model_name='plant',
            name='image_url',
            field=models.URLField(blank=True, default='', max_length=500),
        ),
    ]
