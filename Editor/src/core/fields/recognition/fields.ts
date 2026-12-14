import type { FieldsType } from "../types";
import { recoFieldSchema } from "./schema";

/**
 * 识别字段配置
 */
export const recoFields: Record<string, FieldsType> = {
  DirectHit: {
    params: [recoFieldSchema.roi, recoFieldSchema.roiOffset],
    desc: "直接命中，即不进行识别，直接执行动作。",
  },
  OCR: {
    params: [
      recoFieldSchema.roi,
      recoFieldSchema.roiOffset,
      recoFieldSchema.ocrExpected,
      recoFieldSchema.ocrCondition,
      recoFieldSchema.ocrThreshold,
      recoFieldSchema.replace,
      recoFieldSchema.lengthExpectedOrderBy,
      recoFieldSchema.index,
      recoFieldSchema.onlyRec,
      recoFieldSchema.ocrModel,
      recoFieldSchema.colorFilter,
      recoFieldSchema.ocrEngine,
    ],
    desc: "文字识别。",
  },
  TemplateMatch: {
    params: [
      recoFieldSchema.roi,
      recoFieldSchema.roiOffset,
      recoFieldSchema.template,
      recoFieldSchema.templateMatchThreshold,
      recoFieldSchema.baseOrderBy,
      recoFieldSchema.index,
      recoFieldSchema.templateMatchModes,
      recoFieldSchema.greenMask,
    ],
    desc: '模板匹配，即"找图"。',
  },
  ColorMatch: {
    params: [
      recoFieldSchema.roi,
      recoFieldSchema.roiOffset,
      recoFieldSchema.colorConversionCodes,
      recoFieldSchema.lower,
      recoFieldSchema.upper,
      recoFieldSchema.colorMatchCount,
      recoFieldSchema.connected,
      recoFieldSchema.areaOrderBy,
      recoFieldSchema.index,
    ],
    desc: '颜色匹配，即"找色"。',
  },
  Custom: {
    params: [
      recoFieldSchema.customRecognition,
      recoFieldSchema.customRecognitionParam,
      recoFieldSchema.index,
      recoFieldSchema.customRoi,
      recoFieldSchema.roiOffset,
    ],
    desc: '执行注册的自定义识别器。支持通过 $all / $filtered 返回多个结果，由 index 选择；结果顺序由回调决定，不支持 order_by。',
  },
  FeatureMatch: {
    params: [
      recoFieldSchema.roi,
      recoFieldSchema.roiOffset,
      recoFieldSchema.template,
      recoFieldSchema.featureMatchCount,
      recoFieldSchema.areaOrderBy,
      recoFieldSchema.index,
      recoFieldSchema.greenMask,
      recoFieldSchema.detector,
      recoFieldSchema.ratio,
    ],
    desc: '特征匹配，泛化能力更强的"找图"，具有抗透视、抗尺寸变化等特点。',
  },
  And: {
    params: [
      recoFieldSchema.allOf,
      recoFieldSchema.boxIndex,
      recoFieldSchema.subName,
    ],
    desc: "组合识别（逻辑与）。所有子识别都命中才算成功。",
  },
  Or: {
    params: [recoFieldSchema.anyOf],
    desc: "组合识别（逻辑或）。命中第一个即成功，后续不再识别。",
  },
  NeuralNetworkClassify: {
    params: [
      recoFieldSchema.roi,
      recoFieldSchema.roiOffset,
      recoFieldSchema.labels,
      recoFieldSchema.neuralNetworkClassifyModel,
      recoFieldSchema.neuralNetworkExpected,
      recoFieldSchema.expectedOrderBy,
      recoFieldSchema.index,
    ],
    desc: '深度学习分类，判断图像中的 固定位置 是否为预期的"类别"。',
  },
  NeuralNetworkDetect: {
    params: [
      recoFieldSchema.roi,
      recoFieldSchema.roiOffset,
      recoFieldSchema.labels,
      recoFieldSchema.neuralNetworkDetectModel,
      recoFieldSchema.neuralNetworkExpected,
      recoFieldSchema.templateMatchThreshold,
      recoFieldSchema.areaExpectedOrderBy,
      recoFieldSchema.index,
    ],
    desc: '深度学习目标检测，高级版"找图"。与分类器主要区别在于"找"，即支持任意位置。但通常来说模型复杂度会更高，需要更多的训练集、训练时间，使用时的资源占用（推理开销）也会成倍上涨。',
  },
};
