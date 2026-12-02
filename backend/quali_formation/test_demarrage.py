"""Démarrage du conteneur (gunicorn.conf.py) : migrations, puis fermeture de la connexion à la base avant le lancement
des workers (sinon ils héritent de la même connexion, qui casse à la première requête : 500 juste après un déploiement)."""

import importlib.util
from pathlib import Path
from unittest import mock

from django.db import connections
from django.test import SimpleTestCase

CONFIG = Path(__file__).resolve().parent.parent / 'gunicorn.conf.py'


class DemarrageTests(SimpleTestCase):
    def test_migrations_puis_connexions_fermees_avant_les_workers(self):
        spec = importlib.util.spec_from_file_location('gunicorn_conf', CONFIG)
        module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(module)
        ordre = []
        with mock.patch('django.core.management.call_command', side_effect=lambda *a, **k: ordre.append(a[0])), \
                mock.patch.object(connections, 'close_all', side_effect=lambda: ordre.append('close_all')):
            module.on_starting(server=None)
        self.assertEqual(ordre, ['migrate', 'close_all'])
