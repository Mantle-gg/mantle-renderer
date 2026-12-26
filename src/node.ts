import { setPlatform } from "./platform/types.js";
import { NodePlatform, createNodePlatform } from "./platform/node.js";

const defaultNodePlatform = createNodePlatform();
setPlatform(defaultNodePlatform);

export { NodePlatform, createNodePlatform };
export * from "./main.js";
