/** Background worker as its own process: `npm run worker`. */
import { redis } from "../lib/queue";
import { startWorkers } from "./start";

startWorkers()
  .then((stop) => {
    const shutdown = async () => {
      await stop();
      await redis().quit();
      process.exit(0);
    };
    process.on("SIGINT", shutdown);
    process.on("SIGTERM", shutdown);
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
