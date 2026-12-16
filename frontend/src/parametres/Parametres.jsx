import { useEffect, useState } from 'react'
import './carteYousign.css'
import { EnTetePage } from '../components/EnTetePage'
import { CarteEmails } from './CarteEmails'
import { CarteEmargement } from '../emargement/CarteEmargement'
import { lireConnexionYousign, resultatDuTest, testerConnexionYousign } from './serviceYousign'

// Une ligne par information, libellé à gauche et valeur à droite, séparées par un fin trait (maquette) ;
// « Dernier test » : résultat et date du test (CA4)
function DetailsConnexion({ connexion, test }) {
  const connecte = connexion.connecte
  return (
    <dl className="par-ysg">
      <dt>Connexion</dt>
      <dd><span className={`pill ${connecte ? 'par-ok' : 'par-ko'}`}>{connecte ? 'Connecté' : 'Non connecté'}</span></dd>
      <dt>Environnement</dt>
      <dd>
        {connexion.environnement === 'Production' ? <b>Production</b> : (
          <><b>Sandbox (test)</b><br />
            <span className="par-hint">Données de test uniquement : les signatures n’ont pas de valeur légale.</span></>
        )}
      </dd>
      <dt>Clé API</dt>
      <dd>
        Enregistrée sur le serveur, dans la variable <code>YOUSIGN_API_KEY</code>.<br />
        <span className="par-hint">Elle n’est jamais saisie ni affichée dans l’application, et jamais mise dans le code ni dans Git.</span>
      </dd>
      <dt>Adresse de l’API</dt>
      <dd>{connexion.adresse_api ? <code>{connexion.adresse_api}</code> : 'Non renseignée'}</dd>
      <dt>Dernier test</dt>
      <dd role="status">{test ? resultatDuTest(test) : 'Pas encore testé'}</dd>
    </dl>
  )
}

// SCRUM-248 : carte « Signature électronique (Yousign) » (maquette : prototype-bibliotheque, menu Paramètres).
// La clé reste sur le serveur : l'écran n'affiche que son nom de variable. Pas de webhook (décision métier).
function CarteYousign() {
  const [connexion, setConnexion] = useState(null)
  const [erreur, setErreur] = useState('')
  const [test, setTest] = useState(null)
  const [enCours, setEnCours] = useState(false)

  useEffect(() => {
    let actif = true
    lireConnexionYousign()
      .then((c) => { if (actif) setConnexion(c) })
      .catch((e) => { if (actif) setErreur(e.message) })
    return () => { actif = false }
  }, [])

  async function tester() {
    setEnCours(true)
    setErreur('')
    try {
      const resultat = await testerConnexionYousign()
      setTest(resultat)
      setConnexion((c) => ({ ...c, connecte: resultat.statut === 'REUSSI' }))
    } catch (e) {
      setErreur(e.message)
    } finally {
      setEnCours(false)
    }
  }

  return (
    <section className="card par-carte" aria-labelledby="par-yousign">
      <div className="par-carte-tete">
        <h2 id="par-yousign">Signature électronique (Yousign)</h2>
        <p className="par-hint">Informations de connexion à Yousign. Rien n’est à saisir ici.</p>
      </div>
      {connexion && <DetailsConnexion connexion={connexion} test={test} />}
      {erreur && <p className="par-erreur" role="alert">{erreur}</p>}
      <div className="par-actions par-actions-gauche">
        <button type="button" className="btn btn-line" onClick={() => { void tester() }} disabled={enCours || !connexion}>
          {enCours ? 'Test en cours…' : 'Tester la connexion'}
        </button>
      </div>
    </section>
  )
}

// Page Paramètres (bas du menu et menu du profil) : e-mails d'envoi du centre (SCRUM-206, gestionnaire seulement),
// puis la connexion à Yousign
function Parametres() {
  return (
    <div className="wrap">
      <EnTetePage titre="Paramètres" />
      <CarteEmails />
      <CarteYousign />
      <CarteEmargement />
    </div>
  )
}

export default Parametres
