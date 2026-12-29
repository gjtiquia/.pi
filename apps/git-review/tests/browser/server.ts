import { startServer } from "../../src/index";

const server = startServer(process.argv[2]!, "127.0.0.1");
console.log(server.url.origin);
