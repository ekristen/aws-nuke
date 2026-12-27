package resources

import (
	"context"
	"testing"

	"github.com/gotidy/ptr"
	"github.com/stretchr/testify/assert"
	"go.uber.org/mock/gomock"

	"github.com/aws/aws-sdk-go-v2/service/kafka"
	kafkatypes "github.com/aws/aws-sdk-go-v2/service/kafka/types"

	"github.com/ekristen/aws-nuke/v3/mocks/mock_kafkav2"
)

func Test_Mock_MSKCluster_List(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_kafkav2.NewMockMSKAPI(ctrl)

	mockSvc.EXPECT().ListClustersV2(gomock.Any(), gomock.Any(), gomock.Any()).Return(&kafka.ListClustersV2Output{
		ClusterInfoList: []kafkatypes.Cluster{
			{
				ClusterArn:  ptr.String("arn:aws:kafka:us-east-2:012345678901:cluster/provisioned/abc-1"),
				ClusterName: ptr.String("provisioned"),
				ClusterType: kafkatypes.ClusterTypeProvisioned,
				State:       kafkatypes.ClusterStateActive,
			},
			{
				ClusterArn:  ptr.String("arn:aws:kafka:us-east-2:012345678901:cluster/serverless/abc-2-s2"),
				ClusterName: ptr.String("serverless"),
				ClusterType: kafkatypes.ClusterTypeServerless,
				State:       kafkatypes.ClusterStateActive,
			},
		},
	}, nil)

	lister := &MSKClusterLister{svc: mockSvc}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 2)
	a.Equal("provisioned", *resources[0].(*MSKCluster).Name)
	a.Equal("PROVISIONED", resources[0].(*MSKCluster).ClusterType)
	a.Equal("serverless", *resources[1].(*MSKCluster).Name)
	a.Equal("SERVERLESS", resources[1].(*MSKCluster).ClusterType)
}

func Test_Mock_MSKCluster_List_Pagination(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_kafkav2.NewMockMSKAPI(ctrl)

	gomock.InOrder(
		mockSvc.EXPECT().ListClustersV2(gomock.Any(), gomock.Any(), gomock.Any()).Return(&kafka.ListClustersV2Output{
			ClusterInfoList: []kafkatypes.Cluster{
				{ClusterArn: ptr.String("arn-1"), ClusterName: ptr.String("cluster-1")},
			},
			NextToken: ptr.String("page-2"),
		}, nil),
		mockSvc.EXPECT().ListClustersV2(gomock.Any(), gomock.Any(), gomock.Any()).Return(&kafka.ListClustersV2Output{
			ClusterInfoList: []kafkatypes.Cluster{
				{ClusterArn: ptr.String("arn-2"), ClusterName: ptr.String("cluster-2")},
			},
		}, nil),
	)

	lister := &MSKClusterLister{svc: mockSvc}

	resources, err := lister.List(context.TODO(), testListerOpts)
	a.Nil(err)
	a.Len(resources, 2)
	a.Equal("arn-2", resources[1].(*MSKCluster).String())
}

func Test_Mock_MSKCluster_Remove(t *testing.T) {
	a := assert.New(t)
	ctrl := gomock.NewController(t)
	defer ctrl.Finish()

	mockSvc := mock_kafkav2.NewMockMSKAPI(ctrl)

	r := &MSKCluster{
		svc: mockSvc,
		ARN: ptr.String("arn:aws:kafka:us-east-2:012345678901:cluster/serverless/abc-2-s2"),
	}

	mockSvc.EXPECT().DeleteCluster(gomock.Any(), gomock.Eq(&kafka.DeleteClusterInput{
		ClusterArn: r.ARN,
	})).Return(&kafka.DeleteClusterOutput{}, nil)

	err := r.Remove(context.TODO())
	a.Nil(err)
}

func Test_Mock_MSKCluster_Properties(t *testing.T) {
	a := assert.New(t)

	r := &MSKCluster{
		ARN:         ptr.String("arn:aws:kafka:us-east-2:012345678901:cluster/serverless/abc-2-s2"),
		Name:        ptr.String("serverless"),
		ClusterType: "SERVERLESS",
		State:       string(kafkatypes.ClusterStateActive),
		Tags: map[string]string{
			"msk-test-tag": "msk-test-value",
		},
	}

	props := r.Properties()
	a.Equal("arn:aws:kafka:us-east-2:012345678901:cluster/serverless/abc-2-s2", props.Get("ARN"))
	a.Equal("serverless", props.Get("Name"))
	a.Equal("SERVERLESS", props.Get("ClusterType"))
	a.Equal(string(kafkatypes.ClusterStateActive), props.Get("State"))
	a.Equal("msk-test-value", props.Get("tag:msk-test-tag"))
	a.Equal("arn:aws:kafka:us-east-2:012345678901:cluster/serverless/abc-2-s2", r.String())
}
