# SCRUM-267 (RG-E49) : nouveau modèle d'origine « Feuille d'émargement » (une feuille par demi-journée : en-tête de
# l'organisme, tableau Formation / Date / Horaires / Lieu, puis {{emargement_tableau}}, rempli par le logiciel) et ses
# 3 variables de la demi-journée, chargés tels quels depuis donnees_modeles/. L'ancien modèle d'origine (toute la
# session) est remplacé ; les versions déjà enregistrées par les organismes (Personnalisé, modèles des formations) ne
# sont pas touchées (décision BA du 05/12/2026). Rejouable sans doublon.

import json
from pathlib import Path

from django.db import migrations

FICHIER = Path(__file__).resolve().parent.parent / 'donnees_modeles' / 'modele-origine-feuille-emargement.json'
# Ancien texte, remis si la migration est annulée
ANCIEN = Path(__file__).resolve().parent.parent / 'donnees_modeles' / 'modeles-origine-nouveaux.json'


def charger(apps, schema_editor):
    donnees = json.loads(FICHIER.read_text(encoding='utf-8'))
    modele = donnees['modele']
    apps.get_model('quali_formation', 'ModeleOrigine').objects.update_or_create(type=modele['type'], defaults={
        'nom': modele['nom'], 'version': modele['version'], 'contenu': modele['contenu_html']})
    Variable = apps.get_model('quali_formation', 'Variable')
    codes = [v['code'] for v in donnees['variables']]
    # Juste après les autres variables de la catégorie Session (panneau Variables, RG10)
    suivant = max(Variable.objects.exclude(code__in=codes).values_list('ordre', flat=True), default=0) + 1
    for i, variable in enumerate(donnees['variables']):
        Variable.objects.update_or_create(code=variable['code'], defaults={
            'libelle': variable['libelle'], 'categorie': variable['categorie'], 'ordre': suivant + i,
            'exemple': variable['exemple']})


def retirer(apps, schema_editor):
    donnees = json.loads(FICHIER.read_text(encoding='utf-8'))
    apps.get_model('quali_formation', 'Variable').objects.filter(code__in=[v['code'] for v in donnees['variables']]).delete()
    ancien = next(m for m in json.loads(ANCIEN.read_text(encoding='utf-8')) if m['type'] == 'EMARGEMENT')
    apps.get_model('quali_formation', 'ModeleOrigine').objects.filter(type='EMARGEMENT').update(
        version=ancien['version'], contenu=ancien['contenu_html'])


class Migration(migrations.Migration):

    dependencies = [
        ('quali_formation', '0042_modele_feuille_emargement'),
    ]

    operations = [
        migrations.RunPython(charger, retirer),
    ]
