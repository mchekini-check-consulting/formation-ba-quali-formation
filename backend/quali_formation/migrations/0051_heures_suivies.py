# SCRUM-274 (RG-E32) : la variable « Heures réellement suivies » s'écrit « 13 h 45 » : exemple du dictionnaire mis à
# jour, et le certificat de réalisation d'origine ne répète plus « heures » après la variable (décision BA du
# 06/12/2026). Les versions personnalisées des comptes ne changent pas. Rejouable sans effet.

from django.db import migrations

AVANT = 'pour une durée de <b>{{heures_suivies}}</b> heures (durée prévue'
APRES = 'pour une durée de <b>{{heures_suivies}}</b> (durée prévue'


def appliquer(apps, schema_editor):
    apps.get_model('quali_formation', 'Variable').objects.filter(code='heures_suivies').update(exemple='14 h 00')
    for modele in apps.get_model('quali_formation', 'ModeleOrigine').objects.filter(type='CERTIFICAT'):
        if AVANT in modele.contenu:
            modele.contenu = modele.contenu.replace(AVANT, APRES)
            modele.save(update_fields=['contenu'])


def revenir(apps, schema_editor):
    apps.get_model('quali_formation', 'Variable').objects.filter(code='heures_suivies').update(exemple='14 heures')
    for modele in apps.get_model('quali_formation', 'ModeleOrigine').objects.filter(type='CERTIFICAT'):
        if APRES in modele.contenu:
            modele.contenu = modele.contenu.replace(APRES, AVANT)
            modele.save(update_fields=['contenu'])


class Migration(migrations.Migration):

    dependencies = [
        ('quali_formation', '0050_alertes_emargement'),
    ]

    operations = [
        migrations.RunPython(appliquer, revenir),
    ]
