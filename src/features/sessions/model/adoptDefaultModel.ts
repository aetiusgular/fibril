import { isBlankSession } from "../../projects/model/projectReturn";
import { findModel, hasLiveCatalog } from "./models";
import { newSession, type Session } from "./session";

/**
 * A chat can open before its harness has listed its models, and then holds a
 * stand-in such as "pi:default". Unused, it takes the model a new chat would
 * get now. The same session comes back when there is nothing to change.
 */
export function adoptDefaultModel(session: Session): Session {
  if (!hasLiveCatalog(session.harness) || findModel(session.model) || !isBlankSession(session)) return session;
  const { model, modelSettings } = newSession(session.harness, session.cwd);
  return model === session.model ? session : { ...session, model, modelSettings };
}
