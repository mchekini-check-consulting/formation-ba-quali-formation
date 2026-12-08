from django.db import migrations, models


def marquer_envois_a_part(apps, schema_editor):
    """Envois à part déjà créés : un envoi du plan type dont la ligne a déjà un envoi plus ancien dans la session (une
    ligne du plan type ne crée qu'un envoi, la copie vient d'une date changée pour un apprenant) ; son origine est
    le premier envoi de la ligne."""
    Envoi = apps.get_model('quali_formation', 'Envoi')
    premiers = {}
    for envoi in Envoi.objects.exclude(code_plan='').order_by('id').only('id', 'session_id', 'code_plan'):
        cle = (envoi.session_id, envoi.code_plan)
        if cle in premiers:
            Envoi.objects.filter(pk=envoi.pk).update(a_part=True, origine_id=premiers[cle])
        else:
            premiers[cle] = envoi.pk


class Migration(migrations.Migration):

    dependencies = [
        ('quali_formation', '0054_destinataire_ajoute_apres'),
    ]

    operations = [
        migrations.AddField(
            model_name='envoi',
            name='a_part',
            field=models.BooleanField(default=False),
        ),
        migrations.AddField(
            model_name='envoi',
            name='origine',
            field=models.ForeignKey(blank=True, null=True, on_delete=models.deletion.SET_NULL,
                                    related_name='envois_a_part', to='quali_formation.envoi'),
        ),
        migrations.RunPython(marquer_envois_a_part, migrations.RunPython.noop),
    ]
