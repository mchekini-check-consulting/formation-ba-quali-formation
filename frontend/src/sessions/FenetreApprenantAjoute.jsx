import { useState } from 'react'
import Icone from '../components/Icone'
import { Modal } from '../components/Modal'
import { FenetreDateEnvoi } from './FenetreDateEnvoi'
import {
  aPart, avecChoix, corpsArrivee, infoConventionContrat, lignesArrivee, messageArrivee, nombreCoches, resumeSelection,
  sousTitreChoix, texteRappel,
} from './regleArrivee'
import { libelleMode } from './regleEnvoi'
import { dateAPart, dateFr, envoisApprenantAjoute } from './serviceApi'

const jourMois = (iso) => dateFr(iso).slice(0, 5)

function TypeEnvoi({ ligne }) {
  return (
    <span className={`pt-type pt-type-${ligne.questionnaire ? 'questionnaire' : 'document'}`} aria-hidden="true">
      <Icone nom={ligne.questionnaire ? 'questionnaire' : 'doc'} taille={16} />
    </span>
  )
}

// Rappel « À envoyer vous-même » (maquettes 199_4 et 199_5) : envois créés à la main déjà partis, avec un lien vers
// chaque envoi (fenêtre Destinataires, où « Envoyer » le fait partir)
export function RappelAEnvoyer({ titre, texte, lignes, onOuvrir }) {
  return (
    <section className="ar-rappel" aria-label="À envoyer vous-même">
      <p className="ar-rappel-titre"><Icone nom="alert" taille={18} /> {titre}</p>
      <p className="ar-rappel-texte">{texte}</p>
      <ul>
        {lignes.map((l) => (
          <li key={l.cle}>
            <span className="ar-rappel-date">Envoyé le {jourMois(l.depart)}</span>
            <span><b>{l.nom}</b>{l.pour && <span className="ar-rappel-pour"> · Pour : {l.pour}</span>}</span>
            <button type="button" className="btn-lien" onClick={() => onOuvrir(l)}>Ouvrir l’envoi</button>
          </li>
        ))}
      </ul>
    </section>
  )
}

function LigneArrivee({ ligne, parti, choix, prenom, onCocher, onDate }) {
  const inactive = parti && !ligne.possible
  return (
    <li className={`pt-ligne ar-ligne${inactive || (choix && !ligne.coche && !ligne.ajoute) ? ' pt-ligne-decochee' : ''}`}>
      {/* Première colonne toujours présente (case ou vide) : même mise en page que les lignes « À venir » du plan type */}
      {!choix || ligne.ajoute ? <span /> : (
        <input type="checkbox" className="pt-case" checked={ligne.coche} disabled={inactive}
               aria-label={`${parti ? 'Envoyer' : 'Ajouter'} ${ligne.nom} à ${prenom}`} onChange={onCocher} />
      )}
      <span className="ar-quand">
        {parti ? <b>Envoyé le {jourMois(ligne.envoye_le)}</b> : (
          <button type="button" className="dc-date" disabled={choix && !ligne.coche && !ligne.ajoute}
                  aria-label={`Changer la date de ${ligne.nom} pour ${prenom} : ${dateFr(ligne.date)} à ${ligne.heure}`}
                  onClick={onDate}>
            <b>{jourMois(ligne.date)} · {ligne.heure}</b> <Icone nom="cal" taille={14} />
          </button>
        )}
      </span>
      <TypeEnvoi ligne={ligne} />
      <span className="pt-quoi ar-quoi">
        <b title={ligne.nom}>{ligne.nom}</b>
        <span>Pour : {ligne.pour || '—'}</span>
        {ligne.note && <span className="ar-note">{ligne.note}</span>}
        {!parti && aPart(ligne) && <span className="ar-note">Envoi à part pour {prenom}</span>}
      </span>
      <span className={`fe-mode fe-mode-${ligne.mode.toLowerCase()}`}>{libelleMode(ligne.mode)}</span>
    </li>
  )
}

// SCRUM-199 (maquettes 199_1 et 199_4) : fenêtre ouverte après l'ajout d'un apprenant à une session qui a des envois.
// Plan type : « Déjà envoyés aux autres » (envoyés à lui maintenant) et « À venir » (il est ajouté), cochés par défaut,
// « Plus tard » ne fait rien. Envois créés à la main : rappel « À envoyer vous-même » et envois à venir où il est déjà
// ajouté (« Compris »). Date d'un envoi à venir modifiable pour lui (petite fenêtre « Date d'envoi » de la SCRUM-202) :
// un envoi à part est créé pour lui seul (envoi créé à la main : tout de suite, au « Valider » de la petite fenêtre ;
// plan type : au « Valider » de la grande). « Compris », Échap et la croix ne font que fermer la fenêtre.
// `onTermine(message)` : message de confirmation, ou null.
export function FenetreApprenantAjoute({ session, arrivee, onTermine, onOuvrirEnvoi }) {
  const [lignes, setLignes] = useState(() => lignesArrivee(arrivee))
  const [dateOuverte, setDateOuverte] = useState(null)
  const [enCours, setEnCours] = useState(false)
  const [erreur, setErreur] = useState(null)
  const choix = avecChoix(arrivee)
  const { prenom, nom } = arrivee.apprenant
  const info = infoConventionContrat(arrivee)

  const changer = (groupe, id, modif) => {
    setErreur(null)
    setLignes((l) => ({ ...l, [groupe]: l[groupe].map((x) => (x.id === id ? modif(x) : x)) }))
  }
  const toutCocher = (coche) => setLignes((l) => ({
    partis: l.partis.map((x) => ({ ...x, coche: coche && x.possible })),
    aVenir: l.aVenir.map((x) => ({ ...x, coche })),
  }))

  const aLaMain = lignes.aVenir.filter((l) => l.ajoute).length
  async function valider() {
    if (!choix) {
      onTermine(messageArrivee(arrivee.apprenant, { recus: 0, ajoutes: aLaMain }))
      return
    }
    setEnCours(true)
    try {
      const resultat = await envoisApprenantAjoute(session.id, arrivee.apprenant.id, corpsArrivee(lignes))
      onTermine(messageArrivee(arrivee.apprenant, { ...resultat, ajoutes: resultat.ajoutes + aLaMain }))
    } catch (e) {
      setErreur(e.message)
      setEnCours(false)
    }
  }
  const plusTard = () => { if (!enCours) onTermine(null) }
  async function changerDate(ligne, date, heure) {
    if (ligne.ajoute) {
      const enregistre = await dateAPart(session.id, arrivee.apprenant.id, ligne.id, date, heure)
      changer('aVenir', ligne.id, (l) => ({ ...l, date: enregistre.date, heure: enregistre.heure, aPart: true }))
    } else {
      changer('aVenir', ligne.id, (l) => ({ ...l, date, heure }))
    }
    setDateOuverte(null)
  }
  const ligneDate = lignes.aVenir.find((l) => l.id === dateOuverte)
  const titre = choix ? `Que doit recevoir ${prenom} ${nom} ?` : `${prenom} ${nom} fait maintenant partie de la session`
  return (
    <Modal onFermer={plusTard}>
      <dialog open className="dialog pt-fenetre ar-fenetre" aria-modal="true" aria-labelledby="ar-titre">
        <div className="pe-plan-tete">
          <div>
            <p className="pe-plan-session">Nouvelle inscription · {session.formation_intitule}</p>
            <h2 id="ar-titre">{titre}</h2>
            <p className="pt-sous-titre">
              {choix ? sousTitreChoix(arrivee) : `Les envois de cette session ont été créés à la main. Voici ce qui change pour ${prenom}.`}
            </p>
          </div>
          <button type="button" className="pe-plan-fermer" aria-label="Fermer" onClick={plusTard}><Icone nom="x" taille={20} /></button>
        </div>
        {choix && (
          <div className="pt-barre">
            <span className="pt-tout">
              <button type="button" className="btn-lien" onClick={() => toutCocher(true)}>Tout cocher</button>
              <button type="button" className="btn-lien" onClick={() => toutCocher(false)}>Tout décocher</button>
            </span>
            <span className="pt-compteurs" aria-live="polite"><span>{resumeSelection(lignes)}</span></span>
          </div>
        )}
        {info && (
          <p className="ar-info" role="note">
            <Icone nom="info" taille={18} />
            <span>{info.map((m, i) => (m.fort ? <b key={i}>{m.fort}</b> : <span key={i}>{m.texte}</span>))}</span>
          </p>
        )}
        {arrivee.a_envoyer.length > 0 && (
          <RappelAEnvoyer titre="À envoyer vous-même" texte={texteRappel(arrivee)}
                          lignes={arrivee.a_envoyer.map((l) => ({ ...l, cle: l.id, depart: l.envoye_le }))}
                          onOuvrir={(l) => onOuvrirEnvoi(l.id)} />
        )}
        {erreur && <p className="pt-erreur" role="alert">{erreur}</p>}
        {(lignes.partis.length > 0 || lignes.aVenir.length > 0) && (
          <div className="pt-lignes dc-groupes">
            {lignes.partis.length > 0 && (
              <section aria-label="Déjà envoyés aux autres">
                <h3 className="dc-groupe"><span>Déjà envoyés aux autres</span> · envoyés à {prenom} maintenant</h3>
                <ul className="dc-lignes">
                  {lignes.partis.map((l) => (
                    <LigneArrivee key={l.id} ligne={l} parti choix={choix} prenom={prenom}
                                  onCocher={() => changer('partis', l.id, (x) => ({ ...x, coche: !x.coche }))} />
                  ))}
                </ul>
              </section>
            )}
            {lignes.aVenir.length > 0 && (
              <section aria-label="À venir">
                <h3 className="dc-groupe">
                  <span>{choix ? 'À venir' : 'Envois à venir'}</span> · {prenom} {choix ? 'rejoint les destinataires' : 'fait automatiquement partie des destinataires'}.
                  Changez la date pour envoyer à {prenom} à un autre moment.
                </h3>
                <ul className="dc-lignes">
                  {lignes.aVenir.map((l) => (
                    <LigneArrivee key={l.id} ligne={l} choix={choix} prenom={prenom} onDate={() => setDateOuverte(l.id)}
                                  onCocher={() => changer('aVenir', l.id, (x) => ({ ...x, coche: !x.coche }))} />
                  ))}
                </ul>
                <p className="ar-pied-note">Si vous changez une date, un envoi à part est créé pour {prenom} ; les autres destinataires gardent leur date.</p>
              </section>
            )}
          </div>
        )}
        <div className={`foot${choix ? ' pt-pied' : ''}`}>
          {choix && <button type="button" className="btn-lien" disabled={enCours} onClick={plusTard}>Plus tard</button>}
          <button type="button" className="btn btn-primary" disabled={enCours || (choix && nombreCoches(lignes) === 0 && !lignes.aVenir.some((l) => l.ajoute))}
                  onClick={valider}>
            {choix ? 'Valider' : 'Compris'}
          </button>
        </div>
      </dialog>
      {ligneDate && (
        <FenetreDateEnvoi nomEnvoi={ligneDate.nom} date={ligneDate.date} heure={ligneDate.heure} proposee={ligneDate.depart}
          onAnnuler={() => setDateOuverte(null)}
          onValider={(date, heure) => changerDate(ligneDate, date, heure)} />
      )}
    </Modal>
  )
}
