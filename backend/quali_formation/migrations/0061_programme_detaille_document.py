# SCRUM-110 (suite, RG-110-11 à RG-110-15) : version 2 du modèle d'origine « Programme de formation » (objectifs avec
# leur lettre et programme détaillé en tableau) et ses 2 variables, chargés depuis donnees_modeles/. Comme la 0043 et la
# 0055 : les versions déjà enregistrées par les organismes (Personnalisé, modèles des formations, Word importés) et les
# documents déjà générés ne sont pas touchés. Rejouable sans doublon.

import json
from pathlib import Path

from django.db import migrations

DOSSIER = Path(__file__).resolve().parent.parent / 'donnees_modeles'
FICHIER = DOSSIER / 'modele-origine-programme-v2.json'
ANCIEN = DOSSIER / 'modeles-origine-nouveaux.json'  # version 1, remise si la migration est annulée


def charger(apps, schema_editor):
    donnees = json.loads(FICHIER.read_text(encoding='utf-8'))
    modele = donnees['modele']
    apps.get_model('quali_formation', 'ModeleOrigine').objects.update_or_create(type=modele['type'], defaults={
        'nom': modele['nom'], 'version': modele['version'], 'contenu': modele['contenu_html']})
    Variable = apps.get_model('quali_formation', 'Variable')
    codes = [v['code'] for v in donnees['variables']]
    for variable in donnees['variables']:
        # À la fin de leur catégorie dans le panneau Variables
        suivant = max(Variable.objects.filter(categorie=variable['categorie']).exclude(code__in=codes)
                      .values_list('ordre', flat=True), default=0) + 1 + codes.index(variable['code'])
        Variable.objects.update_or_create(code=variable['code'], defaults={
            'libelle': variable['libelle'], 'categorie': variable['categorie'], 'ordre': suivant,
            'exemple': variable['exemple']})


def retirer(apps, schema_editor):
    donnees = json.loads(FICHIER.read_text(encoding='utf-8'))
    apps.get_model('quali_formation', 'Variable').objects.filter(code__in=[v['code'] for v in donnees['variables']]).delete()
    ancien = next(m for m in json.loads(ANCIEN.read_text(encoding='utf-8')) if m['type'] == 'PROGRAMME')
    apps.get_model('quali_formation', 'ModeleOrigine').objects.filter(type='PROGRAMME').update(
        version=ancien['version'], contenu=ancien['contenu_html'])


class Migration(migrations.Migration):

    dependencies = [
        ('quali_formation', '0060_objectifs_programme'),
    ]

    operations = [
        migrations.RunPython(charger, retirer),
    ]
