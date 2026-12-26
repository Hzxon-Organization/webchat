// Temporary, for K-265: holds the commit of the agent's first setup state until a check-in of its owner has read the answer that
// the agent sent beside it. Two transactions of two chats may commit in either order, so Postgres can choose this one by itself.
import pg from 'pg';
const { query } = pg.Client.prototype;
let held;
pg.Client.prototype.query = function (config, values, callback) {
  const text = config?.text ?? config;
  const params = config?.values ?? values;
  if (!held && process.env.FORCE_NOW && text.includes?.('INSERT INTO webchat.messages') && params[2] === 'sync') {
    held = { by: this, sender: params[1], ...Promise.withResolvers(), committed: Promise.withResolvers() };
    return query.call(this, config, values).then((answer) => (console.log(`force: the setup state is message ${answer.rows[0].id}, and its commit waits`), answer));
  }
  if (held?.by === this && text === 'COMMIT') {
    held.by = undefined;
    return held.promise.then(() => query.call(this, config, values)).finally(held.committed.resolve);
  }
  const done = typeof values === 'function' ? values : callback;
  if (held && !held.read && done && text.includes?.('msg.created_at >')) {
    const late = (error, answer) => {
      const row = answer?.rows.find((r) => r.kind === 'message' && r.sender_id === held.sender);
      if (!row) return done(error, answer);
      held.read = true;
      console.log(`force: a check-in read message ${row.id} without it, and now it commits`);
      held.resolve();
      held.committed.promise.then(() => done(error, answer));
    };
    return typeof values === 'function' ? query.call(this, config, late) : query.call(this, config, values, late);
  }
  return query.call(this, config, values, callback);
};
