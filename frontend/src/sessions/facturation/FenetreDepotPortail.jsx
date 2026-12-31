import { useEffect, useState } from 'react'
import ErreurChargement from '../../components/ErreurChargement'
import { Modal } from '../../components/Modal'
import { useToast } from '../../components/toastContext'
import { EnvoiImpossible } from './FenetreEnvoiFacture'
import { deposerFacture, euros, preparerDepot, telechargerPiece } from './serviceFacturationSession'

const RELANCER = 'puis revenez cliquer sur'
// Textes de la fenêtre selon le client : portail de l'OPCO (SCRUM-301), Chorus Pro (France Travail) ou EDOF (CPF, SCRUM-291)
const TEXTES = {
  OPCO: (f) => ({
    titre: `Déposer sur le portail de ${f.client_nom}`, etape1: '1. Téléchargez les pièces à déposer',
    etape2: `2. Déposez-les sur le portail de ${f.client_nom}`, ouvrir: '↗ Ouvrir le portail', etape3: '3. N° de dépôt',
    exemple: 'ex. OS-DEP-2026-1187', bouton: '✓ J’ai déposé la facture',
    info: <>Le logiciel n’est pas relié au portail de l’OPCO : <b>déposez la facture vous-même</b> sur le site, {RELANCER} « J’ai déposé la facture ».</>,
  }),
  FRANCE_TRAVAIL: () => ({
    titre: 'Déposer sur Chorus Pro', etape1: '1. Téléchargez les pièces à déposer', etape2: '2. Déposez-les sur Chorus Pro',
    ouvrir: '↗ Ouvrir Chorus Pro', etape3: '3. N° de dépôt', exemple: 'ex. 2026-FT-0045812', bouton: '✓ J’ai déposé la facture',
    info: <>Le logiciel n’est pas relié à Chorus Pro : <b>déposez la facture vous-même</b> sur le site, {RELANCER} « J’ai déposé la facture ».</>,
  }),
  CPF: () => ({
    titre: 'Déclarer la réalisation sur EDOF', etape1: '1. Téléchargez la pièce à joindre', etape2: '2. Déclarez sur EDOF',
    ouvrir: '↗ Ouvrir EDOF', etape3: '3. N° de déclaration', exemple: 'ex. 7 0123 4567 8901', bouton: '✓ J’ai déclaré la réalisation',
    info: <>Avec le CPF, il n’y a pas de facture à envoyer à l’apprenant. Le logiciel n’est pas relié à EDOF : <b>déclarez
      vous-même le « service fait »</b> sur votre espace EDOF, {RELANCER} « J’ai déclaré la réalisation ». La Caisse des Dépôts vous
      paiera ensuite.</>,
  }),
}
const textesDepot = (f) => (TEXTES[f.type_client] || TEXTES.OPCO)(f)

// « 12.50 » -> « 12,5 h »
const heures = (texte) => `${String(Number(texte)).replace('.', ',')} h`

function Lecture({ id, libelle, valeur }) {
  return (
    <div className="fa-champ">
      <label htmlFor={id}>{libelle}</label>
      <input id={id} className="inp" value={valeur} readOnly />
    </div>
  )
}

// Rappel avant les étapes : OPCO (pour le compte de, salariés), Chorus Pro (structure, n° d'engagement), EDOF (dossier, heures)
function Rappel({ prep }) {
  const montant = <b>{euros(prep.montant_ttc)}</b>
  if (prep.mode === 'EDOF') {
    return (
      <>
        <div className="fa-colonnes">
          <Lecture id="fa-depot-cpf" libelle="Dossier CPF" valeur={prep.numero_dossier_cpf || '—'} />
          <Lecture id="fa-depot-heures" libelle="Heures réalisées"
                   valeur={`${heures(prep.heures_realisees)} sur ${heures(prep.duree_prevue_heures)}`} />
        </div>
        <div className="fa-total"><span>Montant déclaré</span>{montant}</div>
      </>
    )
  }
  if (prep.mode === 'CHORUS_PRO') {
    return (
      <>
        <div className="fa-colonnes">
          <Lecture id="fa-depot-structure" libelle="Structure France Travail"
                   valeur={`${prep.structure.raison_sociale} · SIRET ${prep.structure.siret}`} />
          <Lecture id="fa-depot-engagement" libelle="N° d’engagement" valeur={prep.numero_engagement} />
        </div>
        <div className="fa-total"><span>Facture {prep.numero_prevu} · {prep.salaries.map((s) => s.nom).join(', ')}</span>{montant}</div>
      </>
    )
  }
  return (
    <div className="fa-total">
      <span>Facture {prep.numero_prevu} · pour le compte de {prep.pour_le_compte_de}
        <small className="fa-total-nombre">{prep.salaries.map((s) => `${s.nom} (dossier ${s.dossier || '—'})`).join(', ')}</small>
      </span>
      {montant}
    </div>
  )
}

// Étapes : télécharger les pièces, les déposer sur le site (lien s'il est connu), n° de dépôt facultatif
function Etapes({ prep, textes, numeroDepot, onNumero }) {
  const toast = useToast()
  const telecharger = (piece) => { telechargerPiece(piece).catch((e) => toast(e.message)) }
  return (
    <div className="fa-corps">
      <p className="fa-info-depot">ℹ <span>{textes.info}</span></p>
      <Rappel prep={prep} />
      <div className="fa-champ">
        <span className="fa-libelle">{textes.etape1}</span>
        <ul className="fa-depot-pieces">
          {prep.pieces.map((p) => (
            <li key={p.nom}>
              <span>{p.nom}</span>
              {p.url
                ? <button type="button" className="fa-lien" aria-label={`Télécharger ${p.nom}`} onClick={() => telecharger(p)}>⤓ Télécharger</button>
                : <span className="fa-facultatif">non disponible</span>}
            </li>
          ))}
        </ul>
      </div>
      <div className="fa-champ">
        <span className="fa-libelle">{textes.etape2}</span>
        {prep.portail_url && (
          <a className="btn btn-line fa-portail" href={prep.portail_url} target="_blank" rel="noopener noreferrer">{textes.ouvrir}</a>
        )}
      </div>
      <div className="fa-champ">
        <label htmlFor="fa-depot-numero">{textes.etape3} <span className="fa-facultatif">(facultatif)</span></label>
        <input id="fa-depot-numero" className="inp" value={numeroDepot} placeholder={textes.exemple}
               onChange={(e) => onNumero(e.target.value)} />
      </div>
    </div>
  )
}

// SCRUM-301 : « Déposer sur le portail de <OPCO> » ; SCRUM-291 : « Déposer sur Chorus Pro » (France Travail) et
// « Déclarer la réalisation sur EDOF » (CPF). Mêmes blocages que l'envoi par e-mail ; le bouton de confirmation donne
// son numéro à la facture, qui passe « Envoyée », sans e-mail.
export function FenetreDepotPortail({ facture, sessionId, onFermer, onDeposee }) {
  const [prep, setPrep] = useState(null)
  const [erreurChargement, setErreurChargement] = useState(null)
  const [numeroDepot, setNumeroDepot] = useState('')
  const [erreur, setErreur] = useState('')
  const [enCours, setEnCours] = useState(false)
  const textes = textesDepot(facture)

  useEffect(() => {
    let actif = true
    preparerDepot(facture.id)
      .then((p) => { if (actif) setPrep(p) })
      .catch((e) => { if (actif) setErreurChargement(e) })
    return () => { actif = false }
  }, [facture.id])

  async function deposer() {
    setEnCours(true)
    setErreur('')
    try {
      onDeposee(await deposerFacture(facture.id, numeroDepot))
    } catch (e) {
      setErreur(e.message)
      setEnCours(false)
    }
  }

  const bloquee = prep?.blocages.length > 0
  const fermer = () => { if (!enCours) onFermer() }
  return (
    <Modal onFermer={fermer}>
      <dialog open className="dialog fa-fenetre fa-fenetre-depot" aria-modal="true" aria-labelledby="fa-depot-titre">
        <h2 id="fa-depot-titre">{bloquee ? 'Envoi impossible pour le moment' : textes.titre}</h2>
        {erreurChargement && <ErreurChargement erreur={erreurChargement} />}
        {!erreurChargement && !prep && <p className="chargement">Chargement…</p>}
        {bloquee && <EnvoiImpossible blocages={prep.blocages} sessionId={sessionId} onFermer={onFermer} />}
        {prep && !bloquee && (
          <>
            <Etapes prep={prep} textes={textes} numeroDepot={numeroDepot} onNumero={setNumeroDepot} />
            {erreur && <p className="fa-avert" role="alert">{erreur}</p>}
            <div className="foot">
              <button type="button" className="btn btn-line" disabled={enCours} onClick={fermer}>Annuler</button>
              <button type="button" className="btn btn-primary" disabled={enCours} onClick={() => { void deposer() }}>
                {enCours ? 'Enregistrement…' : textes.bouton}
              </button>
            </div>
          </>
        )}
        {erreurChargement && (
          <div className="foot"><button type="button" className="btn btn-line" onClick={onFermer}>Fermer</button></div>
        )}
      </dialog>
    </Modal>
  )
}
