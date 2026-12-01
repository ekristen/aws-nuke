package resources

import (
	"context"

	"github.com/aws/aws-sdk-go-v2/service/kafka"

	"github.com/ekristen/libnuke/pkg/registry"
	"github.com/ekristen/libnuke/pkg/resource"
	"github.com/ekristen/libnuke/pkg/types"

	"github.com/ekristen/aws-nuke/v3/pkg/nuke"
)

const MSKClusterResource = "MSKCluster"

func init() {
	registry.Register(&registry.Registration{
		Name:     MSKClusterResource,
		Scope:    nuke.Account,
		Resource: &MSKCluster{},
		Lister:   &MSKClusterLister{},
	})
}

type MSKClusterLister struct {
	svc MSKAPI
}

func (l *MSKClusterLister) List(ctx context.Context, o interface{}) ([]resource.Resource, error) {
	opts := o.(*nuke.ListerOpts)

	svc := l.svc
	if svc == nil {
		svc = kafka.NewFromConfig(*opts.Config)
	}

	resources := make([]resource.Resource, 0)

	paginator := kafka.NewListClustersV2Paginator(svc, &kafka.ListClustersV2Input{})
	for paginator.HasMorePages() {
		page, err := paginator.NextPage(ctx)
		if err != nil {
			return nil, err
		}

		for i := range page.ClusterInfoList {
			cluster := &page.ClusterInfoList[i]
			resources = append(resources, &MSKCluster{
				svc:         svc,
				ARN:         cluster.ClusterArn,
				Name:        cluster.ClusterName,
				ClusterType: string(cluster.ClusterType),
				State:       string(cluster.State),
				Tags:        cluster.Tags,
			})
		}
	}

	return resources, nil
}

type MSKCluster struct {
	svc         MSKAPI
	ARN         *string           `description:"The ARN of the cluster"`
	Name        *string           `description:"The name of the cluster"`
	ClusterType string            `description:"The type of the cluster, either PROVISIONED or SERVERLESS"`
	State       string            `description:"The state of the cluster"`
	Tags        map[string]string `description:"The tags associated with the cluster"`
}

func (r *MSKCluster) Remove(ctx context.Context) error {
	_, err := r.svc.DeleteCluster(ctx, &kafka.DeleteClusterInput{
		ClusterArn: r.ARN,
	})
	return err
}

func (r *MSKCluster) Properties() types.Properties {
	return types.NewPropertiesFromStruct(r)
}

func (r *MSKCluster) String() string {
	return *r.ARN
}
