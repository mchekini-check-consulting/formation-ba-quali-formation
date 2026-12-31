import { useEffect, useState } from 'react'
import ErreurChargement from '../components/ErreurChargement'
import Icone from '../components/Icone'
import { Modal } from '../components/Modal'
import { BoutonFichier, FichierChoisi } from './ChoixFichier'
import { chargerBibliotheque, importerUnFichier } from './fichierEnvoi'
import { FenetreDateEnvoi } from './FenetreDateEnvoi'
import { useBloquerOuvertureFichier, useDepotFichier } from './depotFichier'
import { libelleMode } from './regleEnvoi'
import {
  aAjouter, attenteDe, changerDate, cochees, corpsPlan, datesDepassees, depasseeActive, libelleAAjouter, libelleCategories, libelleCreer,
  libelleDepassees, libelleSelection, lignesInitiales, repereLigne, texteAlerte, titreAlerte,
} from './reglePlanType'
import { creerPlan, dateFr, proposerPlan } from './serviceApi'

const jourMois = (iso) => dateFr(iso).slice(0, 5)

// Alerte « N envois ont une date conseillée dépassée » (maquette 202_6) : date conseillée barrée -> nouvelle date
function AlerteDepassees({ lignes, onAnnuler, onCreer, enCours }) {
  return (
    <Modal onFermer={onAnnuler}>
      <dialog open className="dialog pt-alerte" aria-modal="true" aria-labelledby="pt-alerte-titre">
        <span className="dlg-ic pt-alerte-icone"><Icone nom="alert" taille={26} /></span>
        <h2 id="pt-alerte-titre">{titreAlerte(lignes.length)}</h2>
        <p>{texteAlerte(lignes)}</p>
        <ul className="pt-alerte-liste">
          {lignes.map((l) => (
            <li key={l.code}>
              <span>{l.nom}</span>
              <span><s>{jourMois(l.date_conseillee)}</s> → <b>{jourMois(l.date)} · {l.heure}</b></span>
            </li>
          ))}
        </ul>
        <div className="foot">
          <button type="button" className="btn btn-line" onClick={onAnnuler}>Annuler</button>
          <button type="button" className="btn btn-primary" disabled={enCours} onClick={onCreer}>Créer quand même</button>
        </div>
      </dialog>
    </Modal>
  )
}

function LignePlan({ ligne, session, bibliotheque, onChanger, onDate, onErreur }) {
  const repere = repereLigne(ligne)
  const documentAttendu = ligne.attente === 'DOCUMENT'
  // Glisser-déposer un fichier sur une ligne « document » (maquette 202_2), mêmes règles qu'« Importer un fichier »
  const { survol, gestionnaires } = useDepotFichier(documentAttendu, async (fichier) => {
    try {
      onChanger({ element: await importerUnFichier(session, fichier) })
    } catch (err) {
      onErreur(err.message)
    }
  })
  return (
    <li className={`pt-ligne${depasseeActive(ligne) && ligne.coche ? ' pt-ligne-depassee' : ''}${ligne.coche ? '' : ' pt-ligne-decochee'}${survol ? ' pt-survol' : ''}`}
        {...gestionnaires}>
      <input type="checkbox" className="pt-case" checked={ligne.coche} aria-label={`Garder ${ligne.nom}`}
             onChange={() => onChanger({ coche: !ligne.coche })} />
      <button type="button" className="pt-quand" aria-label={`Changer la date de ${ligne.nom} : ${dateFr(ligne.date)} à ${ligne.heure}`} onClick={onDate}>
        <span className="pt-date-texte"><b>{jourMois(ligne.date)}</b> · {ligne.heure} <Icone nom="cal" taille={14} /></span>
        <span className={`pt-repere ${repere.classe}`}>
          {repere.classe === 'pt-depassee' && <Icone nom="alert" taille={13} />}{repere.texte}
        </span>
      </button>
      <span className={`pt-type pt-type-${ligne.attente.toLowerCase()}`} aria-hidden="true">
        <Icone nom={{ QUESTIONNAIRE: 'questionnaire', QUIZ: 'quiz' }[attenteDe(ligne)] || 'doc'} taille={16} />
      </span>
      <span className="pt-quoi">
        <b title={ligne.nom}>{ligne.nom}</b>
        <span title={libelleCategories(ligne.categories)}>{libelleCategories(ligne.categories)}</span>
        {ligne.motif_blocage && (
          <span className="pt-bloquee"><Icone nom="cadenas" taille={12} /> Bloquée · {ligne.motif_blocage.toLowerCase()}</span>
        )}
      </span>
      {ligne.element
        ? <FichierChoisi element={ligne.element} onRetirer={() => onChanger({ element: null })} />
        : <BoutonFichier session={session} attente={attenteDe(ligne)} nomEnvoi={ligne.nom} codePlan={ligne.code} bibliotheque={bibliotheque}
                         onChoisi={(element) => onChanger({ element })} onErreur={onErreur} />}
      <span className={`fe-mode fe-mode-${ligne.mode.toLowerCase()}`}>{libelleMode(ligne.mode)}</span>
    </li>
  )
}

// SCRUM-202 (maquettes 202_1 à 202_6) : fenêtre « Quels envois voulez-vous garder ? », ouverte par « Partir du plan
// type » (SCRUM-169). Tous les envois du plan type cochés avec leur date calculée ; « Tout cocher / Tout décocher » ;
// compteurs « X documents à ajouter » et « X dates dépassées » ; fichier de chaque ligne (menu ou glisser-déposer pour un
// document, « Choisir un questionnaire » pour un questionnaire) ; date cliquable. « Créer N envois » : alerte s'il reste
// des dates dépassées, sinon création directe. « ‹ Retour » : retour au choix entre plan type et zéro.
export function FenetrePlanType({ session, onRetour, onFermer, onCree }) {
  const [formation, setFormation] = useState(session.formation_intitule)
  const [lignes, setLignes] = useState(null)
  const [bibliotheque, setBibliotheque] = useState(null)
  const [erreurChargement, setErreurChargement] = useState(null)
  const [erreur, setErreur] = useState(null)
  const [dateOuverte, setDateOuverte] = useState(null) // code de la ligne
  const [alerte, setAlerte] = useState(false)
  const [enCours, setEnCours] = useState(false)

  useBloquerOuvertureFichier() // fichier lâché à côté d'une ligne : pas ouvert par le navigateur

  useEffect(() => {
    proposerPlan(session.id).then((r) => { setFormation(r.formation); setLignes(lignesInitiales(r.lignes)) }).catch(setErreurChargement)
    chargerBibliotheque(session).then(setBibliotheque).catch(() => setBibliotheque(null)) // rechargée au besoin par le bouton
  }, [session])

  const changer = (code, modif) => { setErreur(null); setLignes((liste) => liste.map((l) => (l.code === code ? { ...l, ...modif } : l))) }
  const toutCocher = (coche) => setLignes((liste) => liste.map((l) => ({ ...l, coche })))

  async function creer() {
    setEnCours(true)
    try {
      const { envois } = await creerPlan(session.id, corpsPlan(lignes))
      onCree(envois)
    } catch (e) {
      setAlerte(false)
      setErreur(e.message)
      setEnCours(false)
    }
  }
  function demanderCreation() {
    if (datesDepassees(lignes).length > 0) setAlerte(true)
    else void creer()
  }

  const ligneDate = lignes?.find((l) => l.code === dateOuverte)
  const nombre = lignes ? cochees(lignes).length : 0
  const depassees = lignes ? datesDepassees(lignes) : []
  const aChanger = lignes?.some((l) => l.depassee)
  return (
    <Modal onFermer={onFermer}>
      <dialog open className="dialog pt-fenetre" aria-modal="true" aria-labelledby="pt-titre">
        <div className="pe-plan-tete">
          <div>
            <p className="pe-plan-session">Plan type · {formation}</p>
            <h2 id="pt-titre">Quels envois voulez-vous garder ?</h2>
            <p className="pt-sous-titre">
              Décochez ce qui ne concerne pas cette session, et ajoutez le fichier de chaque envoi.{' '}
              {aChanger ? 'Cliquez sur une date pour la changer.' : 'Vous pourrez aussi l’ajouter plus tard.'}
            </p>
          </div>
          <button type="button" className="pe-plan-fermer" aria-label="Fermer" onClick={onFermer}><Icone nom="x" taille={20} /></button>
        </div>
        {!lignes ? (
          erreurChargement ? <ErreurChargement erreur={erreurChargement} /> : <p className="chargement">Chargement du plan type…</p>
        ) : (
          <>
            <div className="pt-barre">
              <span className="pt-tout">
                <button type="button" className="btn-lien" onClick={() => toutCocher(true)}>Tout cocher</button>
                <button type="button" className="btn-lien" onClick={() => toutCocher(false)}>Tout décocher</button>
              </span>
              <span className="pt-compteurs" aria-live="polite">
                <span>{libelleSelection(lignes)} ·</span>
                <span className="pt-compteur pt-compteur-ajouter">{libelleAAjouter(aAjouter(lignes))}</span>
                {depassees.length > 0 && (
                  <span className="pt-compteur pt-compteur-depassees"><Icone nom="alert" taille={14} /> {libelleDepassees(depassees.length)}</span>
                )}
              </span>
            </div>
            {erreur && <p className="pt-erreur" role="alert">{erreur}</p>}
            <ul className="pt-lignes" aria-label="Envois du plan type">
              {lignes.map((l) => (
                <LignePlan key={l.code} ligne={l} session={session} bibliotheque={bibliotheque}
                           onChanger={(modif) => changer(l.code, modif)} onDate={() => setDateOuverte(l.code)} onErreur={setErreur} />
              ))}
            </ul>
          </>
        )}
        <div className="foot pt-pied">
          <button type="button" className="btn-lien pt-retour" onClick={onRetour}>‹ Retour</button>
          <button type="button" className="btn btn-primary" disabled={!lignes || nombre === 0 || enCours} onClick={demanderCreation}>
            {libelleCreer(nombre)}
          </button>
        </div>
      </dialog>
      {ligneDate && (
        <FenetreDateEnvoi nomEnvoi={ligneDate.nom} date={ligneDate.date} heure={ligneDate.heure} proposee={ligneDate.proposee}
          conseillee={{ date: ligneDate.date_conseillee, repere: ligneDate.repere }} depassee={ligneDate.depassee}
          onAnnuler={() => setDateOuverte(null)}
          onValider={(date, heure) => {
            setLignes((liste) => liste.map((l) => (l.code === ligneDate.code ? changerDate(l, date, heure) : l)))
            setDateOuverte(null)
          }} />
      )}
      {alerte && <AlerteDepassees lignes={depassees} enCours={enCours} onAnnuler={() => setAlerte(false)} onCreer={() => void creer()} />}
    </Modal>
  )
}
