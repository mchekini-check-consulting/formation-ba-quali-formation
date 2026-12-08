# Feuille d'émargement plus lisible (proposition Feuille-emargement-proposition.pdf) : version 3 du modèle d'origine
# « Feuille d'émargement » (en-tête initiales + centre + titre, tableau Formation / Date / Horaires / Lieu / Formateur,
# puis {{emargement_tableau}}) et 2 variables : formateur de la demi-journée, initiales de l'organisme. Chargés depuis
# donnees_modeles/. Comme la 0043 : les versions déjà enregistrées par les organismes (Personnalisé, modèles des
# formations, Word importés) et les feuilles déjà lancées ne sont pas touchées (RG-E49). Rejouable sans doublon.

import json
from pathlib import Path

from django.db import migrations

DOSSIER = Path(__file__).resolve().parent.parent / 'donnees_modeles'
FICHIER = DOSSIER / 'modele-origine-feuille-emargement-v3.json'
ANCIEN = DOSSIER / 'modele-origine-feuille-emargement.json'  # version 2, remise si la migration est annulée


def charger(apps, schema_editor):
    donnees = json.loads(FICHIER.read_text(encoding='utf-8'))
    modele = donnees['modele']
    apps.get_model('quali_formation', 'ModeleOrigine').objects.update_or_create(type=modele['type'], defaults={
        'nom': modele['nom'], 'version': modele['version'], 'contenu': modele['contenu_html']})
    Variable = apps.get_model('quali_formation', 'Variable')
    codes = [v['code'] for v in donnees['variables']]
    suivant = max(Variable.objects.exclude(code__in=codes).values_list('ordre', flat=True), default=0) + 1
    for i, variable in enumerate(donnees['variables']):
        Variable.objects.update_or_create(code=variable['code'], defaults={
            'libelle': variable['libelle'], 'categorie': variable['categorie'], 'ordre': suivant + i,
            'exemple': variable['exemple']})


def retirer(apps, schema_editor):
    donnees = json.loads(FICHIER.read_text(encoding='utf-8'))
    apps.get_model('quali_formation', 'Variable').objects.filter(code__in=[v['code'] for v in donnees['variables']]).delete()
    ancien = json.loads(ANCIEN.read_text(encoding='utf-8'))['modele']
    apps.get_model('quali_formation', 'ModeleOrigine').objects.filter(type='EMARGEMENT').update(
        version=ancien['version'], contenu=ancien['contenu_html'])


class Migration(migrations.Migration):

    dependencies = [
        ('quali_formation', '0054_destinataire_ajoute_apres'),
    ]

    operations = [
        migrations.RunPython(charger, retirer),
    ]
