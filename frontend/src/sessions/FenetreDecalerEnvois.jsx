import { useState } from 'react'
import Icone from '../components/Icone'
import { Modal } from '../components/Modal'
import { FenetreDateEnvoi } from './FenetreDateEnvoi'
import { libelleMode } from './regleEnvoi'
import {
  APRES, AVANT, alerteNecessaire, changerDateLigne, choisieActive, choisiesActives, cochees, corpsDecalage, libelleChoisies, libelleDecaler,
  libellePassees, libelleSelection, passeesActives, repereDecalage, resumeDates, sousTitreGroupe, texteBandeau, titreBandeau,
  titreChoisiesAlerte, titrePasseesAlerte,
} from './regleDecalage'
import { dateFr, decalerEnvois } from './serviceApi'

const jourMois = (iso) => dateFr(iso).slice(0, 5)

function BoutonDate({ ligne, onDate, avecHeure = false }) {
  return (
    <button type="button" className="dc-date" aria-label={`Changer la date de ${ligne.nom} : ${dateFr(ligne.date)} à ${ligne.heure}`}
            onClick={() => onDate(ligne.id)}>
      <b>{jourMois(ligne.date)}</b>{avecHeure && <b> · {ligne.heure}</b>} <Icone nom="cal" taille={14} />
    </button>
  )
}

// Alerte « Vérifiez avant de décaler » (maquette 198_2) : dates choisies à la main et dates passées, modifiables
function AlerteDecalage({ lignes, enCours, onDate, onAnnuler, onDecaler }) {
  const choisies = choisiesActives(lignes)
  const passees = passeesActives(lignes)
  return (
    <Modal onFermer={onAnnuler}>
      <dialog open className="dialog pt-alerte dc-alerte" aria-modal="true" aria-labelledby="dc-alerte-titre">
        <span className="dlg-ic pt-alerte-icone"><Icone nom="alert" taille={26} /></span>
        <h2 id="dc-alerte-titre">Vérifiez avant de décaler</h2>
        {choisies.length > 0 && (
          <>
            <p className="dc-alerte-sous-titre">{titreChoisiesAlerte(choisies.length)}</p>
            <ul className="pt-alerte-liste" aria-label="Dates choisies par vous">
              {choisies.map((l) => (
                <li key={l.id}>
                  <span>{l.nom}</span>
                  <span><s>{jourMois(l.ancienne.date)} · {l.ancienne.heure}</s> → <BoutonDate ligne={l} onDate={onDate} avecHeure /></span>
                </li>
              ))}
            </ul>
          </>
        )}
        {passees.length > 0 && (
          <>
            <p className="dc-alerte-sous-titre">{titrePasseesAlerte(passees)}</p>
            <ul className="pt-alerte-liste" aria-label="Dates passées">
              {passees.map((l) => (
                <li key={l.id}>
                  <span>{l.nom}</span>
                  <span><s>{jourMois(l.decalee)}</s> → <BoutonDate ligne={l} onDate={onDate} avecHeure /></span>
                </li>
              ))}
            </ul>
          </>
        )}
        <p className="dc-alerte-aide">Cliquez sur une nouvelle date pour en choisir une autre.</p>
        <div className="foot">
          <button type="button" className="btn btn-line" onClick={onAnnuler}>Annuler</button>
          <button type="button" className="btn btn-primary" disabled={enCours} onClick={onDecaler}>Décaler quand même</button>
        </div>
      </dialog>
    </Modal>
  )
}

function LigneDecalage({ ligne, onCocher, onDate }) {
  const repere = repereDecalage(ligne)
  const signalee = ligne.coche && !ligne.modifiee
  const classe = signalee && ligne.passee ? ' pt-ligne-depassee' : ligne.coche && choisieActive(ligne) ? ' dc-ligne-choisie' : ''
  return (
    <li className={`pt-ligne dc-ligne${classe}${ligne.coche ? '' : ' pt-ligne-decochee'}`}>
      <input type="checkbox" className="pt-case" checked={ligne.coche} aria-label={`Décaler ${ligne.nom}`} onChange={onCocher} />
      <span className="dc-quand">
        <span className="dc-dates">
          <s>{jourMois(ligne.ancienne.date)}</s> → <BoutonDate ligne={ligne} onDate={onDate} /> <span className="dc-heure">· {ligne.heure}</span>
        </span>
        {repere && (
          <span className={`pt-repere ${repere.classe}`}>
            {repere.classe === 'pt-depassee' && <Icone nom="alert" taille={13} />}{repere.texte}
          </span>
        )}
      </span>
      <span className={`pt-type pt-type-${ligne.questionnaire ? 'questionnaire' : 'document'}`} aria-hidden="true">
        <Icone nom={ligne.questionnaire ? 'questionnaire' : 'doc'} taille={16} />
      </span>
      <span className="pt-quoi">
        <b title={ligne.nom}>{ligne.nom}</b>
        {choisieActive(ligne) && (
          <span className="dc-pastille-choisie"><Icone nom="alert" taille={12} /> Date choisie par vous</span>
        )}
        {ligne.destinataires && <span title={ligne.destinataires}>{ligne.destinataires}</span>}
      </span>
      <span className={`fe-mode fe-mode-${ligne.mode.toLowerCase()}`}>{libelleMode(ligne.mode)}</span>
    </li>
  )
}

// SCRUM-198 (maquettes 198_1 et 198_2) : fenêtre « Décaler les envois de la session ? », ouverte après l'enregistrement
// de nouvelles dates de session quand il reste des envois non partis concernés. Envois cochés par défaut, groupés
// « Avant la formation » (suivent le début) et « Pendant et après la formation » (suivent la fin), nouvelle date
// cliquable (petite fenêtre « Date d'envoi » de la SCRUM-202). Dates choisies à la main et dates passées : signalées,
// alerte avant de décaler. « Ne rien décaler » / croix : aucun envoi ne bouge (onTermine(0)).
export function FenetreDecalerEnvois({ session, ancien, nouveau, lignesDepart, onTermine }) {
  const [lignes, setLignes] = useState(lignesDepart)
  const [dateOuverte, setDateOuverte] = useState(null) // id de l'envoi
  const [alerte, setAlerte] = useState(false)
  const [enCours, setEnCours] = useState(false)
  const [erreur, setErreur] = useState(null)

  const changer = (id, modif) => { setErreur(null); setLignes((liste) => liste.map((l) => (l.id === id ? modif(l) : l))) }
  const toutCocher = (coche) => setLignes((liste) => liste.map((l) => ({ ...l, coche })))

  async function enregistrer(corps) {
    setEnCours(true)
    try {
      await decalerEnvois(session.id, corps)
      onTermine(corps.envois.length)
    } catch (e) {
      setAlerte(false)
      setErreur(e.message)
      setEnCours(false)
    }
  }
  const neRienDecaler = () => { if (!enCours) void enregistrer({ envois: [] }) }
  function demanderDecalage() {
    if (alerteNecessaire(lignes)) setAlerte(true)
    else void enregistrer(corpsDecalage(lignes))
  }

  const nombre = cochees(lignes).length
  const choisies = choisiesActives(lignes).length
  const passees = passeesActives(lignes).length
  const ligneDate = lignes.find((l) => l.id === dateOuverte)
  const groupes = [
    { cle: AVANT, titre: 'Avant la formation' },
    { cle: APRES, titre: 'Pendant et après la formation' },
  ].map((g) => ({ ...g, lignes: lignes.filter((l) => l.groupe === g.cle) })).filter((g) => g.lignes.length > 0)
  return (
    <Modal onFermer={neRienDecaler}>
      <dialog open className="dialog pt-fenetre dc-fenetre" aria-modal="true" aria-labelledby="dc-titre">
        <div className="pe-plan-tete">
          <div>
            <p className="pe-plan-session">Dates modifiées · {session.formation_intitule}</p>
            <h2 id="dc-titre">Décaler les envois de la session ?</h2>
            <p className="pt-sous-titre">
              {resumeDates(ancien, nouveau)}<br />
              Les envois avant la formation suivent la date de début, ceux pendant et après suivent la date de fin. Les envois
              déjà partis ne bougent pas. Cliquez sur une date pour la changer.
            </p>
          </div>
          <button type="button" className="pe-plan-fermer" aria-label="Fermer" onClick={neRienDecaler}><Icone nom="x" taille={20} /></button>
        </div>
        <div className="pt-barre">
          <span className="pt-tout">
            <button type="button" className="btn-lien" onClick={() => toutCocher(true)}>Tout cocher</button>
            <button type="button" className="btn-lien" onClick={() => toutCocher(false)}>Tout décocher</button>
          </span>
          <span className="pt-compteurs" aria-live="polite">
            <span>{libelleSelection(lignes)}</span>
            {passees > 0 && <span className="pt-compteur pt-compteur-ajouter"><Icone nom="alert" taille={14} /> {libellePassees(passees)}</span>}
            {choisies > 0 && <span className="pt-compteur pt-compteur-ajouter">{libelleChoisies(choisies)}</span>}
          </span>
        </div>
        {choisies > 0 && (
          <div className="fe-bandeau-attente dc-bandeau" role="note">
            <Icone nom="alert" taille={18} />
            <span><b>{titreBandeau(choisies)}</b> {texteBandeau(choisies)}</span>
          </div>
        )}
        {erreur && <p className="pt-erreur" role="alert">{erreur}</p>}
        <div className="pt-lignes dc-groupes">
          {groupes.map((g) => (
            <section key={g.cle} aria-label={g.titre}>
              <h3 className="dc-groupe"><span>{g.titre}</span> · {sousTitreGroupe(g.cle, ancien, nouveau)}</h3>
              <ul className="dc-lignes">
                {g.lignes.map((l) => (
                  <LigneDecalage key={l.id} ligne={l} onDate={setDateOuverte}
                                 onCocher={() => changer(l.id, (x) => ({ ...x, coche: !x.coche }))} />
                ))}
              </ul>
            </section>
          ))}
        </div>
        <div className="foot pt-pied">
          <button type="button" className="btn-lien" disabled={enCours} onClick={neRienDecaler}>Ne rien décaler</button>
          <button type="button" className="btn btn-primary" disabled={nombre === 0 || enCours} onClick={demanderDecalage}>
            {libelleDecaler(nombre)}
          </button>
        </div>
      </dialog>
      {alerte && (
        <AlerteDecalage lignes={lignes} enCours={enCours} onDate={setDateOuverte} onAnnuler={() => setAlerte(false)}
                        onDecaler={() => void enregistrer(corpsDecalage(lignes))} />
      )}
      {ligneDate && (
        <FenetreDateEnvoi nomEnvoi={ligneDate.nom} date={ligneDate.date} heure={ligneDate.heure} proposee={ligneDate.proposee}
          onAnnuler={() => setDateOuverte(null)}
          onValider={(date, heure) => { changer(ligneDate.id, (l) => changerDateLigne(l, date, heure)); setDateOuverte(null) }} />
      )}
    </Modal>
  )
}
