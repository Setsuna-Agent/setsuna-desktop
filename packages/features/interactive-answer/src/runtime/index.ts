import { requiredCapability } from '@setsuna-desktop/feature-core/capability';
import { createFeatureProjectionStore, defineRuntimeDependencies, defineRuntimeFeature, runtimeRouteRegistrarCapability,
  threadEventReaderCapability } from '@setsuna-desktop/feature-core/runtime';
import * as api from '../contracts/index.js';
import { AnswerService } from './service.js';
import { initial, reduce } from './projection.js';
export { projectAnswerSource } from './service.js';

export const interactiveAnswerRuntimeFeature = defineRuntimeFeature({
  definition: api.answerFeature,
  dependencies: defineRuntimeDependencies({
    host: requiredCapability(api.answerHost), routes: requiredCapability(runtimeRouteRegistrarCapability),
    reader: requiredCapability(threadEventReaderCapability),
  }),
  setup(context) {
    const { host, reader, routes } = context.dependencies;
    const store = createFeatureProjectionStore({
      eventReader: reader, checkpoint: { key: 'interactive-answer:1', codec: api.projectionCodec },
      initialState: initial, reduce,
    });
    const service = new AnswerService(host, store);
    context.scope.track(store, s => s.dispose());
    routes.register(context.scope, api.readAnswer, input => service.read(input));
    routes.register(context.scope, api.saveState, input => service.update(input));
    routes.register(context.scope, api.resetState, input => service.update(input));
  },
});
