import json
import logging
import re
from datetime import UTC, datetime

# Attributs par défaut d'un LogRecord (dépend de la version de Python) : tout
# le reste vient de extra={...} (layer, durationMs...) et doit être recopié
# tel quel dans la ligne JSON.
_DEFAULT_RECORD_ATTRS = set(logging.makeLogRecord({}).__dict__) | {"message"}
# Émargement (SCRUM-264, 265, 268, 269) : lien du formateur, QR code, laissez-passer et lien de l'apprenant sont dans l'adresse ;
# Django l'écrit dans ses avertissements (« Not Found: /emargement/scan/<jeton>/ ») : remplacés par « *** »
_JETON_EMARGEMENT = re.compile(r"(/emargement/(?:formateur|scan|presence|lien)/)[^/\s'\"]+")


def masquer(texte: str) -> str:
    return _JETON_EMARGEMENT.sub(r"\1***", texte)


class JsonFormatter(logging.Formatter):
    """Une ligne JSON par log sur stdout : time/level/msg + champs extra. Pour une exception, seulement son
    type (champ error) : son message et sa trace peuvent contenir des données personnelles ou des valeurs SQL."""

    def format(self, record: logging.LogRecord) -> str:
        payload = {
            "time": datetime.fromtimestamp(record.created, tz=UTC)
            .isoformat(timespec="milliseconds")
            .replace("+00:00", "Z"),
            "level": record.levelname.lower(),
            "msg": record.getMessage(),
        }
        for key, value in record.__dict__.items():
            if key not in _DEFAULT_RECORD_ATTRS:
                payload[key] = value
        if record.exc_info and record.exc_info[0]:
            payload.setdefault("error", record.exc_info[0].__name__)
        # ensure_ascii=False : accents écrits tels quels (« société », pas « soci\u00e9t\u00e9 »)
        return masquer(json.dumps(payload, default=str, ensure_ascii=False))
