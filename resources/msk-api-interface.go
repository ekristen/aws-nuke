package resources

import (
	"context"

	"github.com/aws/aws-sdk-go-v2/service/kafka"
)

// MSKAPI is the subset of the kafka client surface used by the MSK resources.
// Defining it as an interface lets the listers and resources be exercised with
// a gomock-generated fake.
type MSKAPI interface {
	ListClustersV2(ctx context.Context, params *kafka.ListClustersV2Input,
		optFns ...func(*kafka.Options)) (*kafka.ListClustersV2Output, error)
	DeleteCluster(ctx context.Context, params *kafka.DeleteClusterInput,
		optFns ...func(*kafka.Options)) (*kafka.DeleteClusterOutput, error)
}
