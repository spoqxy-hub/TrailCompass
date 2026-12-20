import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  serverExternalPackages: [
    '@aws-sdk/client-dynamodb',
    '@aws-sdk/lib-dynamodb',
    '@aws-sdk/client-iot-data-plane',
    '@aws-sdk/client-kinesis',
    '@aws-sdk/client-sagemaker-runtime',
    '@aws-sdk/client-sfn',
    '@aws-sdk/client-s3',
    '@aws-sdk/client-sts',
    '@aws-sdk/client-pinpoint-sms-voice-v2',
    'aws-jwt-verify',
  ],
  devIndicators: false,
};
export default nextConfig;
